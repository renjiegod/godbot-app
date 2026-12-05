export const WORKBENCH_DESKTOP = 'workbench-frames-v1'

export type DesktopInput = {
  type: 'button' | 'move' | 'wheel' | 'key' | 'text' | 'reset'
  x?: number
  y?: number
  button?: number
  down?: boolean
  dx?: number
  dy?: number
  code?: string
  text?: string
}

type Frame = { sequence: number; width: number; height: number; jpeg: string }
type DesktopRPC = <T>(method: string, params: object, options: { signal: AbortSignal; timeoutMs: number }) => Promise<T>

// The workbench stream stays on the paired, encrypted RPC link. Only one
// frame request and one ordered input request are in flight per viewer.
export function connectWorkbenchDesktop(
  rpc: DesktopRPC,
  sessionId: string,
  onFrame: (url: string, frame: Frame) => void,
  onError: (error: unknown) => void,
) {
  const abort = new AbortController()
  const options = { signal: abort.signal, timeoutMs: 5000 }
  const pending: DesktopInput[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let sending = false
  let after = 0
  const firstFrameDeadline = Date.now() + 12_000

  function close() {
    abort.abort()
    clearTimeout(timer)
    pending.length = 0
  }
  function fail(error: unknown) {
    if (!abort.signal.aborted) {
      close()
      onError(error)
    }
  }
  async function poll() {
    try {
      const start = Date.now()
      const frame = await rpc<Partial<Frame>>('desktop.frame', { sessionId, after }, options)
      if (abort.signal.aborted) return
      if (frame.jpeg) {
        const { sequence, width, height, jpeg } = frame
        if (!sequence || !width || !height || !Number.isSafeInteger(sequence) || sequence <= after ||
            width < 2 || width > 1280 || height < 2 || height > 1280 || jpeg.length > 349528) {
          throw new Error('The host returned an invalid desktop frame')
        }
        after = sequence
        onFrame('data:image/jpeg;base64,' + jpeg, { sequence, width, height, jpeg })
      } else if (!after && Date.now() > firstFrameDeadline) {
        throw new Error('The host did not deliver a desktop frame')
      }
      timer = setTimeout(poll, Math.max(0, 130 - (Date.now() - start)))
    } catch (error) {
      fail(error)
    }
  }
  async function drain() {
    sending = true
    try {
      while (!abort.signal.aborted && pending.length) {
        await rpc('desktop.input', { sessionId, input: pending.shift() }, options)
      }
    } catch (error) {
      pending.length = 0
      const code = (error as { code?: string })?.code
      if (code !== 'SCOPE_DENIED' && code !== 'CONTROL_UNAVAILABLE') fail(error)
    } finally {
      sending = false
    }
  }
  function send(input: DesktopInput) {
    if (abort.signal.aborted) return
    if (input.type === 'move' && pending.at(-1)?.type === 'move') {
      pending[pending.length - 1] = input
      return
    }
    if (pending.length >= 64) {
      fail(new Error('Desktop input could not keep up with the connection'))
      return
    }
    pending.push(input)
    if (!sending) void drain()
  }
  void poll()
  return { close, send }
}
