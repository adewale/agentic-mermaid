import { expect, test } from 'bun:test'
import { Script, createContext } from 'node:vm'
import { minifyBrowserRuntime, minifyBrowserScript } from '../../scripts/build/runtime-minify.ts'

test('browser module compression preserves observable calls, getters, coercion and inline-script safety', async () => {
  const source = `/*! @license runtime-minify-contract */
    export let count = 0;
    export function increment() { return ++count; }
    export function arity(first, second, third) { return this.label + first; }
    export function defaults(first, second = 2, third) { return [first + second + third, arguments.length]; }
    export function readUnused(object) { object.value; }
    export const payload = '</script><script>untrusted</script>';
    export function inspect() {
      const events = [];
      const object = { get value() {
        events.push('get');
        return { [Symbol.toPrimitive](hint) { events.push(hint); return 7; } };
      } };
      object.value;
      const value = +object.value;
      let error;
      try { events.push('throw'); throw new Error('retained diagnostic'); }
      catch (failure) { error = failure.message; }
      const sparse = [, undefined];
      return { events, value, error, holes: [Object.hasOwn(sparse, 0), Object.hasOwn(sparse, 1)],
        negativeZero: Object.is(-0, -0), notANumber: Number.isNaN(0 / 0) };
    }
  `
  const compressed = await minifyBrowserRuntime(source)
  expect(compressed).toContain('@license runtime-minify-contract')
  expect(compressed).not.toMatch(/<\/script/i)
  const module = await import(`data:text/javascript;base64,${Buffer.from(compressed).toString('base64')}`) as {
    count: number
    increment(): number
    arity: ((this: { label: string }, first: number, second?: number, third?: number) => string)
    defaults(first: number, second: number | undefined, third: number): [number, number]
    readUnused(object: { readonly value: unknown }): void
    payload: string
    inspect(): unknown
  }
  expect(module.arity.length).toBe(3)
  expect(module.arity.call({ label: 'owner:' }, 7)).toBe('owner:7')
  expect(module.defaults.length).toBe(1)
  expect(module.defaults(1, undefined, 3)).toEqual([6, 3])
  let externalGetterReads = 0
  module.readUnused({ get value() { externalGetterReads++; return 1 } })
  expect(externalGetterReads).toBe(1)
  expect(module.payload).toBe('</script><script>untrusted</script>')
  expect(module.inspect()).toEqual({
    events: ['get', 'get', 'number', 'throw'], value: 7, error: 'retained diagnostic',
    holes: [false, true], negativeZero: true, notANumber: true,
  })
  expect(module.count).toBe(0)
  expect(module.increment()).toBe(1)
  expect(module.count).toBe(1)
})

test('browser compression retains a valid empty ESM module when all declarations are unused', async () => {
  const compressed = await minifyBrowserRuntime('/* generated type-only boundary */ const unused = 1;')
  expect(compressed).toBe('')
  const module = await import(`data:text/javascript;base64,${Buffer.from(compressed).toString('base64')}`)
  expect(Object.keys(module)).toEqual([])
})

test('classic site minification preserves global declarations, receivers and shader string contents', async () => {
  const source = `/*! @license classic-site-contract */
    // Authoring prose has no runtime effect.
    var publicValue = 7;
    let lexicalValue = 9;
    var outerReceiverMatches = this === globalThis;
    function publicReceiver(first, second, third) {
      return [this === globalThis, first, arguments.length, lexicalValue];
    }
    var result = publicReceiver(publicValue);
    var shaderSource = 'void main() {\\n // retain shader comment\\n}';
    var payload = '</script><script>untrusted</script>';
  `
  const compacted = await minifyBrowserScript(source)
  expect(compacted).toContain('@license classic-site-contract')
  expect(compacted).not.toContain('Authoring prose')
  expect(compacted).not.toMatch(/<\/script/i)
  const globals = createContext({})
  new Script(compacted).runInContext(globals)
  expect(globals.publicValue).toBe(7)
  expect(globals.outerReceiverMatches).toBe(true)
  expect(globals.publicReceiver.length).toBe(3)
  expect(Array.from(globals.result)).toEqual([true, 7, 1, 9])
  expect(Object.hasOwn(globals, 'lexicalValue')).toBe(false)
  expect(globals.shaderSource).toBe('void main() {\n // retain shader comment\n}')
  expect(globals.payload).toBe('</script><script>untrusted</script>')
})
