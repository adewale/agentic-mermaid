// argv: file URL of the compacted entry module to consume.
interface CompactedEntry {
  readonly count: number
  step(): void
  arity(first: number, second: number): number
  observe(): string[]
  peer(): Promise<{ advance(): number }>
}
const consumer = await import(process.argv[2]!) as CompactedEntry
const initial = { count: consumer.count, arity: consumer.arity.length, result: consumer.arity(7,8), observations: consumer.observe() };
consumer.step(); const stepped = consumer.count;
const peer = (await consumer.peer()).advance();
console.log(JSON.stringify({initial,stepped,peer,count:consumer.count,observations:consumer.observe()}));
