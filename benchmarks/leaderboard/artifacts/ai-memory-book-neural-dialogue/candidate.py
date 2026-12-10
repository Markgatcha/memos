"""Development lexical ranker. Only raw speaker/text utterances and queries enter."""
import math
from collections import Counter, defaultdict
from baseline import Dialogue as Baseline
from memory_book.text import terms

DEFAULTS = dict(idf_power=1.0, direct=0.0, context=1.0, named=1.25,
                personal=1.16, asking=.86, length=0.0, coverage=0.0,
                phrase=0.0, diversity=0.0, spread=0.0, radius=2.0,
                lexical_diversity=0.0, stem_dedupe=False, grammar=False,
                feedback=0.0, feedback_docs=3, feedback_terms=12, feedback_context=.5,
                ask_scale=None, stop_extra=False, near1=1.0, near2=1.0, near3=1.0,
                backward=1.0, forward=1.0, cross_speaker=1.0, ask_forward=1.0,
                proximity_power=1.0, rare_context=0.0, last_weight=1.0, ask_terms=False)

class Dialogue(Baseline):
    def __init__(self, variant='context', params=None):
        super().__init__(variant)
        self.params = DEFAULTS | (params or {})
        self.prepared = {}
        self.raw = {}

    def add(self, utterances):
        for p,(speaker,text) in enumerate(utterances):
            self.raw[self.sessions,p] = text
        super().add(utterances)
        self.prepared.clear()

    def flush(self):
        super().flush()
        db=self.book.db
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_vocab USING fts5vocab(pages_stem_fts, 'instance')")
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_query USING fts5(body, tokenize='porter unicode61')")
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_query_vocab USING fts5vocab(dialogue_query, 'instance')")
        self.positions=defaultdict(lambda: defaultdict(list))
        self.inverted=defaultdict(dict)
        for term,rid,offset in db.execute("SELECT term,doc,offset FROM dialogue_vocab WHERE col='body'"):
            key=self.keys[rid]
            self.positions[key][term].append(offset)
        for key,positions in self.positions.items():
            for t,pp in positions.items(): self.inverted[t][key]=len(pp)
        ignored=set(terms(' '.join(' '.join(s) for s in self.speakers)))
        ignored.update(terms('have has had he she his her him they their them there been'))
        self.ignored=ignored
        import re
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_question_parts USING fts5(body, tokenize='porter unicode61')")
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS dialogue_question_part_vocab USING fts5vocab(dialogue_question_parts, 'instance')")
        db.execute('DELETE FROM dialogue_question_parts')
        inverse={k:rid for rid,k in self.keys.items()}
        for key,text in self.raw.items():
            parts=' '.join(re.findall(r'[^?!.]*\?',text))
            if parts:db.execute('INSERT INTO dialogue_question_parts(rowid,body) VALUES (?,?)',(inverse[key],' '.join(terms(parts))))
        self.question_terms=defaultdict(set)
        for term,rid in db.execute('SELECT term,doc FROM dialogue_question_part_vocab'):
            self.question_terms[self.keys[rid]].add(term)
        self.lengths={k:len(terms(text)) for k,text in self.raw.items()}
        self.lexical={k:set(terms(text,query=True))-ignored for k,text in self.raw.items()}
        df=Counter(t for ts in self.lexical.values() for t in ts)
        self.lexweight={t:math.log((len(self.turns)+1)/(n+.5)) for t,n in df.items()}
        self.lexnorm={k:sum(self.lexweight[t] for t in ts) for k,ts in self.lexical.items()}

    def prepare(self, question):
        cachekey=(question,self.params["grammar"],self.params["stop_extra"],self.params["near1"],self.params["near2"],self.params["near3"],self.params["backward"],self.params["forward"],self.params["cross_speaker"],self.params["ask_forward"],self.params["last_weight"],self.params["ask_terms"])
        if cachekey in self.prepared:return self.prepared[cachekey]
        if not self.keys:self.flush()
        import re
        if self.params['grammar']:
            question=re.sub(r"\b(?:what|which) (?:kind|type|sort)s? of\b", "what", question,flags=re.I)
            question=re.sub(r"\b(?:in )?what ways?\b", "what", question,flags=re.I)
        query=tuple(terms(question))
        named={n for n in self.speakers if n and any(n==query[i:i+len(n)] for i in range(len(query)))}
        extra=set('all also any anything both each either ever every few many more most much neither only other same several so some such than too very yet just already still up out down over under again once while until'.split()) if self.params['stop_extra'] else set()
        tokens=[t for t in dict.fromkeys(terms(question,query=True)) if t not in self.ignored and t not in extra]
        db=self.book.db
        db.execute('DELETE FROM dialogue_query')
        db.execute('INSERT INTO dialogue_query(body) VALUES (?)',(' '.join(tokens),))
        stems=[r[0] for r in db.execute('SELECT term FROM dialogue_query_vocab ORDER BY offset')]
        features=defaultdict(list)
        active=[]
        for stem in stems:
            matches=self.inverted.get(stem,{})
            if not matches:continue
            idf=math.log((len(self.turns)+1)/(len(matches)+.5))
            if stem==stems[-1]:idf*=self.params['last_weight']
            active.append(stem)
            prox={}
            for session,pos in matches:
                for d,f in ((0,1),(-1,.60),(1,.62),(-2,.30),(2,.30),(-3,.18),(3,.18)):
                    key=session,pos+d
                    if key in self.turns:
                        if d:
                            f*=self.params['near'+str(abs(d))]
                            f*=self.params['backward' if d<0 else 'forward']
                            if self.turns[key][0]!=self.turns[session,pos][0]:f*=self.params['cross_speaker']
                            if d==1 and self.turns[session,pos][2] and (not self.params['ask_terms'] or stem in self.question_terms[session,pos]):f*=self.params['ask_forward']
                        prox[key]=max(prox.get(key,0),f)
            for key,f in prox.items():features[key].append((stem,idf,f,key in matches))
        pairs=list(zip(stems,stems[1:]))
        phr={}
        for key in features:
            pp=self.positions[key]
            pairscores=[]
            for a,b in pairs:
                if a==b or a not in pp or b not in pp:continue
                gap=min((abs(y-x) for x in pp[a] for y in pp[b]), default=999)
                if gap<=3:
                    ia=math.log((len(self.turns)+1)/(len(self.inverted[a])+.5))
                    ib=math.log((len(self.turns)+1)/(len(self.inverted[b])+.5))
                    pairscores.append(min(ia,ib)/(1+.5*(gap-1)))
            phr[key]=sum(pairscores)
        result=(named,features,len(active),phr)
        self.prepared[cachekey]=result
        return result

    def search(self,question,limit):
        if limit<=0 or not self.turns:return []
        if self.variant=='native':return super().search(question,limit)
        named,features,count,phr=self.prepare(question)
        p=self.params
        scores={}
        for key,fs in features.items():
            if p['stem_dedupe']:
                fs=list({f[0]:f for f in fs}.values())
            score=0.0; direct=0.0; matched=0
            for stem,idf,f,own in fs:
                w=idf**p['idf_power']
                score+=w*((1+p['direct']) if own else f**p['proximity_power']*p['context']*(idf/3)**p['rare_context'])
                if own:direct+=w;matched+=1
            score+=p['coverage']*direct*max(0,matched-1)/max(1,count-1)
            score+=p['phrase']*phr[key]
            speaker,personal,asking=self.turns[key]
            if speaker in named:score*=p['named']
            if personal:score*=p['personal']
            if asking and not personal:score*=p['asking']
            if asking and p['ask_scale'] is not None:score*=p['ask_scale']
            score/=(max(10,self.lengths[key])/40)**p['length']
            scores[key]=score
        self.last_scores=scores
        ranked=sorted(scores,key=lambda k:(-scores[k],k))
        if p['feedback'] and ranked:
            seeds=ranked[:p['feedback_docs']]
            stop=set(terms(' '.join(self.ignored)))
            from memory_book.text import STOP
            db=self.book.db
            db.execute('DELETE FROM dialogue_query')
            db.execute('INSERT INTO dialogue_query(body) VALUES (?)',(' '.join(STOP | self.ignored),))
            stop.update(r[0] for r in db.execute('SELECT term FROM dialogue_query_vocab'))
            query_stems={f[0] for fs in features.values() for f in fs}
            weights=defaultdict(float)
            for seed in seeds:
                tokens=self.positions[seed]
                for t,pp in tokens.items():
                    if t in stop or t in query_stems:continue
                    idf=math.log((len(self.turns)+1)/(len(self.inverted[t])+.5))
                    weights[t]+=scores[seed]/scores[ranked[0]]*idf*(1+math.log(len(pp)))/max(10,self.lengths[seed])**.5
            expansion=sorted(weights,key=lambda t:(-weights[t],t))[:p['feedback_terms']]
            feedback=defaultdict(float)
            for t in expansion:
                prox={}
                for session,pos in self.inverted[t]:
                    for d,f in ((0,1),(-1,.60),(1,.62),(-2,.30),(2,.30)):
                        key=session,pos+d
                        if key in self.turns:prox[key]=max(prox.get(key,0),f if not d else f*p['feedback_context'])
                for key,f in prox.items():feedback[key]+=weights[t]*f
            scale=scores[ranked[0]]/max(feedback.values(),default=1)
            for key,f in feedback.items():
                speaker,personal,asking=self.turns[key]
                if speaker in named:f*=p['named']
                if personal:f*=p['personal']
                if asking and not personal:f*=p['asking']
                scores[key]=scores.get(key,0)+p['feedback']*f*scale
            ranked=sorted(scores,key=lambda k:(-scores[k],k))
        if not (p['diversity'] or p['spread'] or p['lexical_diversity']):return ranked[:limit]
        pool=ranked[:max(100,limit*10)]
        selected=[];counts=Counter()
        while pool and len(selected)<limit:
            def rank(key):
                near=max((math.exp(-abs(key[1]-s[1])/p['radius']) for s in selected if key[0]==s[0]),default=0)
                lex=0
                if p['lexical_diversity']:
                    a=self.lexical[key]
                    lex=max((sum(self.lexweight[t] for t in a & self.lexical[s]) / max(1, min(self.lexnorm[key], self.lexnorm[s])) for s in selected),default=0)
                value=scores[key]*(1-p['diversity']*near)*(1-p['lexical_diversity']*lex)/(1+p['spread']*counts[key[0]])
                return -value,key
            key=min(pool,key=rank);selected.append(key);pool.remove(key);counts[key[0]]+=1
        return selected
