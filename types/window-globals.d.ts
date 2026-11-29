// What the extension's own scripts hang on `window`, typed from where each is
// assigned (the file is named per entry). Only names with a real assignment
// belong here; a flag nobody sets does not.

type HsCleanup = {
  setInterval(fn: () => void, ms: number): ReturnType<typeof setInterval>
  setIntervalIfVisible(fn: () => void, ms: number): ReturnType<typeof setInterval>
  clearInterval(id: ReturnType<typeof setInterval>): void
  /** callers pass a diagnostic label as a 3rd argument; it is ignored */
  setTimeout(fn: () => void, ms: number, label?: string): ReturnType<typeof setTimeout>
  clearTimeout(id: ReturnType<typeof setTimeout>): void
  /** keep a module-load interval across SPA reinit's drain (multichat/bootstrap.js) */
  persistInterval(id: ReturnType<typeof setInterval>): void
  /** timers of page-lifetime work (storage, network, sockets): they survive a channel switch */
  setPageTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>
  setPageInterval(fn: () => void, ms: number): ReturnType<typeof setInterval>
  setPageIntervalIfVisible(fn: () => void, ms: number): ReturnType<typeof setInterval>
  trackObserver<T extends { disconnect(): void }>(observer: T): T
  untrackObserver(observer: { disconnect(): void } | null | undefined): void
  /** a string among `a`/`b` is a label, not options — see lib/cleanup.js */
  trackListener(target: EventTarget | null | undefined, event: string, handler: EventListenerOrEventListenerObject, a?: AddEventListenerOptions | boolean | string, b?: AddEventListenerOptions | boolean | string): void
  untrackListener(target: EventTarget | null | undefined, event: string, handler: EventListenerOrEventListenerObject): void
  addEventListener: HsCleanup['trackListener']
  removeEventListener: HsCleanup['untrackListener']
  raf(fn: FrameRequestCallback): number
  cancelRaf(id: number): void
  destroyAll(): void
}

/** what src/lib/cleanup.js publishes: no page-lifetime timers (multichat/bootstrap.js adds those) */
type HsLibCleanup = Omit<HsCleanup, 'persistInterval' | 'setPageTimeout' | 'setPageInterval' | 'setPageIntervalIfVisible'>

interface Window {
  /** src/lib/cleanup.js */
  heatsyncCleanup: HsLibCleanup
  /** src/content/shared-utils.js */
  HS: {
    createLifecycle(opts?: { onAbort?: Function }): { signal: AbortSignal; cleanup: any; abort: () => void }
    setSiteOverlay(gate: string, on: boolean): Promise<void>
    getFiber(el: Element): any
    safeSend(message: Record<string, unknown>, opts?: { onInvalidated?: () => void }): Promise<any>
    apiFetch(path: string, opts?: { method?: string; body?: unknown; auth?: boolean }): Promise<any>
    showToast(message: string, type?: string, durationMs?: number): void
    copyText(text: string): Promise<boolean>
    uploadMediaFiles(fileList: FileList | File[]): Promise<string[]>
    mountEmoteStrip(opts: { inputOf: (e: Event) => unknown; resolve: unknown; signal?: AbortSignal }): void
    initMainWorldNonce(): string
    getMainWorldNonce(): string | null
    /** set by src/content/content.js once the modifier table is up */
    isModifierWord?: (word: string) => boolean
  }
  /** src/content/platform-detector.js */
  heatsyncPlatform: {
    detectPlatform(): 'twitch' | 'kick' | 'youtube' | null
    getPlatformSelectors(): { container: string; message: string; username: string; messageText: string } | null
    waitForChatContainer(): Promise<Element>
  }
  /** src/multichat/notifs.js — devtools handle on the notifs singleton */
  HsNotifs: {
    registerLayer(name: string, def?: object): void
    registerType(name: string, def: { layer?: string } & Record<string, unknown>): void
    emit(typeName: string, data?: Record<string, unknown>): unknown
    dismiss(id: unknown): void
    dismissByKey(typeName: string, key: string): void
    updateLayout(ctx?: unknown): void
    setActiveChannels(channels: Set<string> | null): void
    _layers: Map<string, unknown>
    _types: Map<string, unknown>
  }
  /** src/content/early-inject-main.js: emote hash/id -> url */
  __heatsyncEmoteUrls: Record<string, string>
  /** src/content/early-inject-main.js */
  __hsNativeWebSocket: typeof WebSocket
  /** src/content/chat-injector.js */
  _queuedMessages: unknown[]
  /** src/multichat: text -> time of a stream event already shown */
  _hsStreamEventDedup: Map<string, number>
  _hsStaleEmotes: Map<string, unknown>
  __hsZwProbed: Set<string>
  __hsModifierToastSeen: Set<string>
  /** src/content/content.js */
  heatsyncGetRecentChatters: (...args: unknown[]) => unknown
  /** src/content/vi-mode.js */
  __hsViDetachNow: (el: Element) => void
}
