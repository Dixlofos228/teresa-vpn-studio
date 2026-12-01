export function factCaption(fact) {
  return [fact.description,fact.hashtags].filter(Boolean).join('\n\n');
}

export function createCaptionPlan(facts,random=Math.random) {
  const plans=new Map();
  function deal() {
    const deck=[...facts];
    for(let index=deck.length-1;index>0;index--) {
      const other=Math.floor(random()*(index+1));
      [deck[index],deck[other]]=[deck[other],deck[index]];
    }
    return deck;
  }
  return (fileId,accountId)=>{
    if(!plans.has(fileId)) plans.set(fileId,{deck:deal(),assigned:new Map()});
    const plan=plans.get(fileId);
    if(!plan.assigned.has(accountId)) {
      if(!plan.deck.length) plan.deck=deal();
      plan.assigned.set(accountId,plan.deck.pop());
    }
    return plan.assigned.get(accountId);
  };
}
