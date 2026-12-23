export function createWhatsAppEventsHub(whatsAppService) {
  const subscribers = new Set()

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const response of subscribers) response.write(payload)
  }

  whatsAppService.events.on('status', (status) => broadcast('status', status))
  whatsAppService.events.on('message', (message) => broadcast('message', message))
  whatsAppService.events.on('sync', (sync) => broadcast('sync', sync))

  return (_request, response) => {
    response.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    })
    response.flushHeaders()
    response.write('retry: 3000\n\n')
    response.write(`event: status\ndata: ${JSON.stringify({ status: whatsAppService.getStatus().status })}\n\n`)
    subscribers.add(response)

    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), 25000)
    response.on('close', () => {
      clearInterval(heartbeat)
      subscribers.delete(response)
    })
  }
}
