"""Turn retrieval over one AI-Memory-Book project per isolated conversation.

All returned items are individual original utterances. Nearby turns influence
ranking without sharing an output slot. Context is stronger for a two-turn
continuation and for a response to a matching question sentence. No inquiry history or QA metadata.
"""

import json
import math
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from memory_book import MemoryBook
from memory_book.text import terms


class Dialogue:
    """Read/write one fresh conversation in an isolated database."""

    def __init__(self, variant="context"):
        if variant not in ("context", "native"):
            raise ValueError(variant)
        self.variant = variant
        self.book = MemoryBook(":memory:", segmentation="turn", cache_size=0)
        self.sessions = 0
        self.speakers = set()
        self.turns = {}
        self.keys = {}
        self.question_text = {}

    def add(self, utterances):
        """Add a session of (speaker, raw text) tuples in original order."""
        ordinal = self.sessions
        messages = [
            {"role": "user", "content": f"{speaker}: {text}"}
            for speaker, text in utterances
        ]
        # Fixed, monotonic timestamps for stable native tie-breaking.
        stamp = datetime(2000, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=ordinal)
        self.book.ingest({
            "project": "chat", "session_id": str(ordinal), "title": "Discussion",
            "created_at": stamp.isoformat(), "messages": messages,
        })
        self.sessions += 1
        for pos, (speaker, text) in enumerate(utterances):
            name = tuple(terms(speaker))
            self.speakers.add(name)
            personal = bool(re.search(r"\b(?:i|me|my|we|our|mine)\b", text, re.I))
            self.turns[ordinal, pos] = (name, personal, "?" in text)
            self.question_text[ordinal, pos] = " ".join(terms(" ".join(
                re.findall(r"[^?!.]*\?", text))))
        self.keys.clear()

    def flush(self):
        """Materialize the mapping from indexed pages to source coordinates."""
        self.keys = {}
        for rid, raw in self.book.db.execute("SELECT rid, source_refs FROM pages"):
            ref, = json.loads(raw)
            self.keys[rid] = int(ref["session_id"]), ref["turn_index"]
        if set(self.keys.values()) != self.turns.keys():
            raise ValueError("Turn and page indexes diverged")
        self.book.db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_questions "
                             "USING fts5(body, tokenize='porter unicode61')")
        self.book.db.execute("DELETE FROM dialogue_questions")
        self.book.db.executemany(
            "INSERT INTO dialogue_questions(rowid,body) VALUES (?,?)",
            [(rid, self.question_text[key]) for rid, key in self.keys.items()
             if self.question_text[key]],
        )

    def search(self, question, limit):
        if limit <= 0 or not self.turns:
            return []
        if self.variant == "native":
            hits = self.book.recall(question, project="chat", use_cache=False,
                                    budget_chars=100000, temporal="relevance", limit=limit)
            return [(int(ref["session_id"]), ref["turn_index"])
                    for h in hits["results"] for ref in h["source_refs"]]
        if not self.keys:
            self.flush()
        query = tuple(terms(question))
        named = {name for name in self.speakers if name and any(
            name == query[i:i + len(name)] for i in range(len(query)))}
        ignored = {word for name in self.speakers for word in name}
        ignored.update("have has had he she his her him they their them there been".split())
        scores = defaultdict(float)
        for token in dict.fromkeys(terms(question, query=True)):
            if token in ignored:
                continue
            # AI-Memory-Book's porter index maps inflection variants together.
            matches = [self.keys[r[0]] for r in self.book.db.execute(
                "SELECT rowid FROM pages_stem_fts WHERE pages_stem_fts MATCH ?",
                ('body:"' + token.replace('"', '""') + '"',))]
            if not matches:
                continue
            idf = math.log((len(self.turns) + 1) / (len(matches) + 0.5))
            match_set = set(matches)
            questions = {self.keys[r[0]] for r in self.book.db.execute(
                "SELECT rowid FROM dialogue_questions WHERE dialogue_questions MATCH ?",
                ('body:"' + token.replace('"', '""') + '"',))}
            # A term repeated nearby contributes its strongest signal only.
            # Immediate replies inherit a stronger signal only when the word
            # occurs in an actual question sentence of the preceding turn.
            proximity = {}
            for session, pos in matches:
                for distance, factor in ((0, 1), (-1, .60), (1, .62), (-2, .75),
                                         (2, .75), (-3, .18), (3, .18)):
                    key = (session, pos + distance)
                    if key in self.turns:
                        if distance == 1 and (session, pos) in questions:
                            factor *= 2
                        proximity[key] = max(proximity.get(key, 0), factor)
            for key, factor in proximity.items():
                scores[key] += idf * (1 if key in match_set else factor)

        def rank(key):
            speaker, personal, asking = self.turns[key]
            score = scores[key]
            if speaker in named:
                score *= 1.25
            if personal:
                score *= 1.16
            if asking and not personal:
                score *= .86
            return -score, key

        return sorted(scores, key=rank)[:limit]

    def close(self):
        self.book.close()
