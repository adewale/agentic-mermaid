// argv: file URL of the Bun-built compacted entry module to consume.
interface CompactedEntry {
  readonly count: number
  step(): void
  arity(first: number, second: number): number
  observe(): number
  peer(): Promise<{ advance(): [number, Error] }>
  OwnedError: new (message: string) => Error
}
const module = await import(process.argv[2]!) as CompactedEntry
const initial = module.count; module.step(); const [peer,error] = (await module.peer()).advance();
console.log(JSON.stringify({initial,peer,count:module.count,owned:error instanceof module.OwnedError,arity:module.arity.length,value:module.arity(7,8),reads:module.observe()}));
