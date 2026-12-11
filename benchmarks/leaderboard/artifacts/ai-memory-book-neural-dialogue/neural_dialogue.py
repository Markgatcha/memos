"""Optional local cross-encoder fusion over forty individual utterance candidates.

The candidate search and model receive raw utterances and the question only.
Each final result remains one original utterance; surrounding turns are used
only for relevance scoring and do not enter an output evidence slot.
"""
import math
from collections import defaultdict
from baseline import Dialogue as LexicalDialogue
from memory_book.text import terms
from rerank import CrossEncoder

_MODEL=None

def model():
    global _MODEL
    if _MODEL is None:_MODEL=CrossEncoder()
    return _MODEL

class Dialogue(LexicalDialogue):
    def __init__(self,variant='context'):
        super().__init__(variant)
        self.raw={}
        self.reranker=model()

    def add(self,utterances):
        for pos,row in enumerate(utterances):self.raw[self.sessions,pos]=tuple(row)
        super().add(utterances)

    def candidates(self,question,limit=40):
        if not self.keys:self.flush()
        query=tuple(terms(question))
        named={name for name in self.speakers if name and any(name==query[i:i+len(name)] for i in range(len(query)))}
        ignored={word for name in self.speakers for word in name}
        ignored.update('have has had he she his her him they their them there been'.split())
        scores=defaultdict(float)
        for token in dict.fromkeys(terms(question,query=True)):
            if token in ignored:continue
            matches=[self.keys[r[0]] for r in self.book.db.execute(
                'SELECT rowid FROM pages_stem_fts WHERE pages_stem_fts MATCH ?',
                ('body:"'+token.replace('"','""')+'"',))]
            if not matches:continue
            idf=math.log((len(self.turns)+1)/(len(matches)+.5));proximity={}
            for session,pos in matches:
                for distance,factor in ((0,1),(-1,.60),(1,.62),(-2,.75),(2,.75),(-3,.18),(3,.18)):
                    key=session,pos+distance
                    if key in self.turns:
                        if distance==1 and self.turns[session,pos][2]:factor*=1.5
                        proximity[key]=max(proximity.get(key,0),factor)
            for key,factor in proximity.items():scores[key]+=idf*factor
        for key in scores:
            speaker,personal,asking=self.turns[key]
            if speaker in named:scores[key]*=1.25
            if personal:scores[key]*=1.16
            if asking and not personal:scores[key]*=.86
        ranked=sorted(scores,key=lambda key:(-scores[key],key))[:limit]
        return ranked,scores

    def search(self,question,limit):
        if limit<=0 or not self.turns:return []
        if self.variant=='native':return super().search(question,limit)
        ranked,scores=self.candidates(question)
        if not ranked:return []
        def line(key):
            speaker,text=self.raw[key]
            return f'{speaker}: {text}'
        own=[line(key) for key in ranked]
        context=['\n'.join(line((s,j)) for j in range(p-1,p+2) if (s,j) in self.raw) for s,p in ranked]
        own_logits=self.reranker.predict(question,own)
        context_logits=self.reranker.predict(question,context)
        fused={key:.25*a+.75*b+12*math.log(max(1e-9,scores[key]/scores[ranked[0]]))
               for key,a,b in zip(ranked,own_logits,context_logits)}
        return sorted(ranked,key=lambda key:(-fused[key],key))[:min(limit,10)]
