// Run after the site probe preload registers its styles.
const { HOSTED_TOOLS } = await import('../../../mcp/hosted-server.ts')
console.log(JSON.stringify(HOSTED_TOOLS))
