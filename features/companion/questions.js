// Only an ordinary question whose full text fits on the phone can be answered
// there. Native review forms retain their original DSH detail and controls.
export function phoneQuestion(items) {
  if (!Array.isArray(items) || !items.length || items.length>6) return null
  const rows = []
  for (const question of items) {
    if (question.intent || question.detail || !question.question || (question.options?.length ?? 0)>12) return null
    let text = question.question
    for (const [i,option] of (question.options || []).entries()) {
      text += '\n'+(i+1)+'. '+option.label+(option.description?' — '+option.description:'')
    }
    if (Buffer.byteLength(text)>2200) return null
    rows.push(text)
  }
  return rows
}

export function phoneAnswer(question, raw) {
  const text = raw.trim()
  if (!text || text.length>1500) return null
  const opts = question.options || []
  if (opts.length && /^\d+(?:\s*[,，]\s*\d+)*$/.test(text)) {
    const numbers = [...new Set(text.split(/[,，]/).map(Number))]
    if ((!question.multiSelect && numbers.length!==1) || numbers.some(n=>n<1||n>opts.length)) return null
    return {id:question.id,selected:numbers.map(n=>opts[n-1].label)}
  }
  return {id:question.id,selected:[],custom:text}
}
