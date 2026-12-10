"""Model-free session retrieval, with no benchmark IDs or answers as inputs.

The native baseline calls unchanged MemoryBook.recall. The optional ranker
combines Porter-stemmed term rarity at session and adjacent-message scopes.
Every index is an in-memory database built from original role/content only.
"""
import json
import math
from collections import defaultdict
from datetime import datetime, timezone, timedelta

from memory_book import MemoryBook
from memory_book.text import terms, index_text

# General English auxiliary/pronominal vocabulary, independent of any dataset.
EXTRA_STOP = frozenset("have has had he she his her him they their them there been being am its itself myself yourself ourselves themselves mine yours ours theirs such very also any some each both other more most much many all not no so than then just really actually able get got getting make made would could should will shall may might must let lets".split())


def timestamp(value, ordinal):
    for fmt in ("%Y/%m/%d (%a) %H:%M", "%Y/%m/%d (%a) %H:%M:%S", "%Y-%m-%d", "%Y/%m/%d"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            pass
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).isoformat()
    except ValueError:
        # Stable fallback is only used for an unsupported timestamp format.
        return (datetime(2000, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=ordinal)).isoformat()


class SessionMemory:
    def __init__(self, sessions, dates):
        self.book = MemoryBook(":memory:", segmentation="session", cache_size=0)
        self.count = len(sessions)
        self.keys = {}
        self.message_keys = {}
        self.messages_by_session = []
        active_sessions = 0
        self.book.db.execute("CREATE VIRTUAL TABLE lexical_messages USING fts5(body, tokenize='porter unicode61')")
        for ordinal, messages in enumerate(sessions):
            if not any(m["content"].strip() and m["role"] in {"user", "assistant", "tool"} for m in messages):
                self.messages_by_session.append([])
                continue
            active_sessions += 1
            self.book.ingest({"project": "memory", "session_id": str(ordinal),
                              "title": "Conversation", "task_title": "Conversation",
                              "created_at": timestamp(dates[ordinal], ordinal),
                              "messages": [{"role": m["role"], "content": m["content"]} for m in messages]})
            message_ids = []
            for pos, message in enumerate(messages):
                cur = self.book.db.execute("INSERT INTO lexical_messages(body) VALUES(?)", (index_text(message["content"]),))
                self.message_keys[cur.lastrowid] = (ordinal, pos, message["role"])
                message_ids.append(cur.lastrowid)
            self.messages_by_session.append(message_ids)
        for rid, refs in self.book.db.execute("SELECT rid, source_refs FROM pages"):
            sessions = {int(ref["session_id"]) for ref in json.loads(refs)}
            if len(sessions) != 1:
                raise ValueError("A session page must have exactly one source session")
            self.keys[rid] = sessions.pop()
        if len(self.keys) != active_sessions:
            raise ValueError("Session segmentation did not produce one page per session")

    def native(self, question):
        # K=20 is applied after mapping/deduplicating external IDs in the harness.
        result = self.book.recall(question, project="memory", use_cache=False,
                                  budget_chars=100000, limit=50,
                                  temporal="relevance", strategy="book")
        return list(dict.fromkeys(int(ref["session_id"]) for row in result["results"] for ref in row["source_refs"]))

    def features(self, question):
        tokens = list(dict.fromkeys(token for token in terms(question, query=True) if token not in EXTRA_STOP))
        n = self.count
        session_scores = {p: [0.0] * n for p in (1, 2)}
        window_scores = {p: defaultdict(float) for p in (1, 2)}
        user_scores = {p: [0.0] * n for p in (1, 2)}
        term_matches = []
        query_parts = []
        for token in tokens:
            expr = 'body:"' + token.replace('"', '""') + '"'
            matches = {self.keys[row[0]] for row in self.book.db.execute(
                "SELECT rowid FROM pages_stem_fts WHERE pages_stem_fts MATCH ?", (expr,))}
            if not matches:
                continue
            query_parts.append(expr)
            idf = math.log(1 + (n - len(matches) + .5) / (len(matches) + .5))
            term_matches.append({"token": token, "documentFrequency": len(matches), "idf": idf})
            message_matches = [self.message_keys[row[0]] for row in self.book.db.execute(
                "SELECT rowid FROM lexical_messages WHERE lexical_messages MATCH ?", (expr,))]
            windows = {}
            users = set()
            for session, pos, role in message_matches:
                if role == "user":
                    users.add(session)
                for offset, weight in ((0, 1), (-1, .75), (1, .75), (-2, .35), (2, .35)):
                    target = pos + offset
                    if 0 <= target < len(self.messages_by_session[session]):
                        windows[session, target] = max(weight, windows.get((session, target), 0))
            for p in (1, 2):
                rarity = idf ** p
                for session in matches:
                    session_scores[p][session] += rarity
                for key, proximity in windows.items():
                    window_scores[p][key] += rarity * proximity
                for session in users:
                    user_scores[p][session] += rarity
        concentrated = {p: [0.0] * n for p in (1, 2)}
        for p in (1, 2):
            for (session, _), score in window_scores[p].items():
                concentrated[p][session] = max(concentrated[p][session], score)
        bm25 = [0.0] * n
        if query_parts:
            for rid, score in self.book.db.execute(
                "SELECT rowid, bm25(pages_stem_fts,0,0,1,0) score FROM pages_stem_fts WHERE pages_stem_fts MATCH ? ORDER BY score", (" OR ".join(query_parts),)):
                bm25[self.keys[rid]] = -score
        return {"session1": session_scores[1], "session2": session_scores[2],
                "window1": concentrated[1], "window2": concentrated[2],
                "user1": user_scores[1], "user2": user_scores[2], "bm25": bm25,
                "terms": term_matches}

    @staticmethod
    def rank(features, config):
        score = [0.0] * len(features["session1"])
        for name, weight in config.items():
            if not weight:
                continue
            values = features[name]
            scale = max(values, default=0)
            if scale <= 0:
                continue
            for i, value in enumerate(values):
                score[i] += weight * value / scale
        # Ordinal ties are independent of benchmark evidence IDs and labels.
        return sorted((i for i in range(len(score)) if score[i] > 0), key=lambda i: (-score[i], i))

    def close(self):
        self.book.close()
