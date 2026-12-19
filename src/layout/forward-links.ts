/**
 * Which links run forward when the author's links are read in source order.
 *
 * A link is forward unless it is a self-loop or its target already reaches
 * its source through the forward links before it: the author wrote the link
 * that closes a cycle last, so that link runs back (mermaid#660's earn
 * group, official State #16). One exception keeps a node from starting the
 * flow when the flow comes to it: a link written from a node no forward link
 * has touched yet, into a node one has, waits while as many links enter its
 * source as leave it. It is read again once a forward link touches its
 * source, or after every other link. mermaid#3856 writes each choice's
 * `return` before the links into the choice (`retSAVED_default --> SAVED`,
 * then nine `SAVED --> retSAVED_default`); read in order, each choice came
 * before its state and its nine links ran back where one does. A node with
 * more links out than in starts the flow where its first link is written
 * (mermaid#4813's C, with eight links to B and one back). Holding links
 * back stands only when it runs fewer links back than reading in written
 * order does, since running fewer back is what it is for; otherwise the
 * written order stands (the generated cyclic-labelled-11 case: 5 back
 * against 4).
 *
 * Returns one flag per link: true for forward.
 */
export function forwardLinkFlags(links: ReadonlyArray<{ readonly source: string; readonly target: string }>): boolean[] {
  const held = readLinks(links, true), written = readLinks(links, false)
  const back = (forward: readonly boolean[]) => forward.reduce((count, isForward, index) => count + (!isForward && links[index]!.source !== links[index]!.target ? 1 : 0), 0)
  return back(held) < back(written) ? held : written
}

function readLinks(links: ReadonlyArray<{ readonly source: string; readonly target: string }>, hold: boolean): boolean[] {
  const forward = links.map(() => false)
  const outgoing = new Map<string, Set<string>>()
  const touched = new Set<string>()
  const linksIn = new Map<string, number>(), linksOut = new Map<string, number>()
  for (const { source, target } of links) {
    if (source === target) continue
    linksOut.set(source, (linksOut.get(source) ?? 0) + 1)
    linksIn.set(target, (linksIn.get(target) ?? 0) + 1)
  }
  const reaches = (from: string, to: string): boolean => {
    if (from === to) return true
    const targets = outgoing.get(from)
    if (!targets) return false
    // Set membership agrees with the traversal's strict equality for string IDs.
    if (typeof to === 'string' && targets.has(to)) return true
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length > 0) {
      const id = stack.pop()!
      if (id === to) return true
      if (seen.has(id)) continue
      seen.add(id)
      for (const next of outgoing.get(id) ?? []) stack.push(next)
    }
    return false
  }
  const waiting = new Map<string, number[]>()
  const read = (index: number): void => {
    const { source, target } = links[index]!
    const targets = outgoing.get(source)
    if (targets?.has(target)) { forward[index] = true; return }
    if (reaches(target, source)) return
    forward[index] = true
    if (targets) targets.add(target)
    else outgoing.set(source, new Set([target]))
    for (const id of [source, target]) {
      if (touched.has(id)) continue
      touched.add(id)
      const held = waiting.get(id)
      if (held) {
        waiting.delete(id)
        for (const next of held) read(next)
      }
    }
  }
  links.forEach(({ source, target }, index) => {
    if (source === target) return
    if (hold && !touched.has(source) && touched.has(target) && (linksIn.get(source) ?? 0) >= (linksOut.get(source) ?? 0)) {
      const held = waiting.get(source)
      if (held) held.push(index)
      else waiting.set(source, [index])
      return
    }
    read(index)
  })
  for (const index of [...waiting.values()].flat().sort((a, b) => a - b)) read(index)
  return forward
}
