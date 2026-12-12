// Prints the MCP protocol versions each server accepts, read from the same
// authorities the servers use, for probe-python.py.
import { SUPPORTED_PROTOCOL_VERSIONS as hosted } from '../../src/mcp/hosted-server.ts'
import { STDIO_PROTOCOL_VERSIONS as stdio } from '../../src/mcp/server.ts'
console.log(JSON.stringify({ hosted, stdio }))
