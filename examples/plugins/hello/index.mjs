import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { Server } from "@modelcontextprotocol/server";

const server = new Server(
  { name: 'weflow-plugin-hello', version: '0.1.0' },
  { capabilities: { tools: {} } },
)

server.setRequestHandler('tools/list', async () => ({
  tools: [
    {
      name: 'echo',
      description: '把收到的文本原样返回。用来确认插件链路是否打通。',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '想回显的文本' },
        },
        required: ['text'],
      },
    },
  ],
}))

server.setRequestHandler('tools/call', async (request) => {
  const { name, arguments: args = {} } = request.params
  if (name !== 'echo') {
    return { content: [{ type: 'text', text: `未知工具：${name}` }], isError: true }
  }
  const text = typeof args.text === 'string' ? args.text : ''
  if (!text) {
    return { content: [{ type: 'text', text: 'text 不能为空' }], isError: true }
  }
  return { content: [{ type: 'text', text: `回声：${text}` }] }
})

await server.connect(new StdioServerTransport())
