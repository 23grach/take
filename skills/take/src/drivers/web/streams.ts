type Listener = EventListenerOrEventListenerObject;

export function streamsWithTime(longestPause: number): void {
  const w = window as unknown as { __takeStreams?: true; __pwClock?: { controller?: { _embedder?: { performanceNow(): number } } } };
  const real = w.__pwClock?.controller?._embedder;
  if (w.__takeStreams || !real) return;
  w.__takeStreams = true;

  const pacer = () => {
    let [due, came] = [0, 0];
    return () => {
      const [now, realNow] = [performance.now(), real.performanceNow()];
      due = Math.max(now, due + Math.min(longestPause, Math.round(realNow - came)));
      came = realNow;
      return due - now;
    };
  };
  const after = (wait: number, deliver: () => void) => void (wait > 0 ? setTimeout(deliver, wait) : deliver());

  const bodies = new WeakMap<ReadableStream, ReadableStream | null>();
  const paced = (body: ReadableStream<Uint8Array>) => {
    const reader = getReader.call(body) as ReadableStreamDefaultReader<Uint8Array>;
    const pace = pacer();
    return new ReadableStream({
      type: 'bytes',
      async start(controller) {
        const pump = async (): Promise<void> => {
          const { done, value } = await reader.read();
          after(pace(), () => {
            if (!done) return controller.enqueue(value as Uint8Array<ArrayBuffer>);
            controller.close();
            controller.byobRequest?.respond(0);
          });
          if (!done) return pump();
        };
        pump().catch((e) => after(pace(), () => controller.error(e)));
      },
      cancel: (why) => reader.cancel(why),
    });
  };
  const { getReader } = ReadableStream.prototype;
  const own = Object.getOwnPropertyDescriptor(Response.prototype, 'body')!;
  Object.defineProperty(Response.prototype, 'body', {
    ...own,
    get(this: Response) {
      const body = own.get!.call(this) as ReadableStream | null;
      if (body && !bodies.has(body)) bodies.set(body, null);
      return body;
    },
  });
  for (const name of ['getReader', 'pipeThrough', 'pipeTo', 'tee', 'values', 'cancel', Symbol.asyncIterator] as const) {
    const stream = ReadableStream.prototype as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>;
    const plain = stream[name];
    stream[name] = function (this: ReadableStream, ...a: unknown[]) {
      const known = bodies.get(this);
      if (known === null && name !== 'cancel' && !this.locked) bodies.set(this, paced(this));
      return plain.apply(bodies.get(this) ?? this, a);
    };
  }

  const sources = new WeakMap<EventTarget, { pace: ReturnType<typeof pacer>; heard: Map<Listener, EventListener>; on: Map<string, Listener | null> }>();
  const sourceOf = (of: EventTarget) => {
    if (!sources.has(of)) sources.set(of, { pace: pacer(), heard: new Map(), on: new Map() });
    return sources.get(of)!;
  };
  const waits = new WeakMap<Event, number>();
  const later = (of: EventTarget, listener: Listener): EventListener => {
    const { pace, heard } = sourceOf(of);
    if (!heard.has(listener))
      heard.set(listener, (e) => {
        if (!waits.has(e)) waits.set(e, pace());
        after(waits.get(e)!, () => (typeof listener === 'function' ? listener.call(of, e) : listener.handleEvent(e)));
      });
    return heard.get(listener)!;
  };
  for (const kind of [WebSocket, EventSource]) {
    const { addEventListener, removeEventListener } = kind.prototype;
    kind.prototype.addEventListener = function (this: EventTarget, type: string, listener: Listener | null, options?: AddEventListenerOptions | boolean) {
      if (listener) addEventListener.call(this, type, later(this, listener), options);
    };
    kind.prototype.removeEventListener = function (this: EventTarget, type: string, listener: Listener | null, options?: EventListenerOptions | boolean) {
      if (listener) removeEventListener.call(this, type, later(this, listener), options);
    };
    for (const type of ['open', 'message', 'error', 'close']) {
      const handler = Object.getOwnPropertyDescriptor(kind.prototype, `on${type}`);
      if (!handler) continue;
      Object.defineProperty(kind.prototype, `on${type}`, {
        ...handler,
        get(this: EventTarget) {
          return sourceOf(this).on.get(type) ?? null;
        },
        set(this: EventTarget, listener: Listener | null) {
          sourceOf(this).on.set(type, listener);
          handler.set!.call(this, listener && later(this, listener));
        },
      });
    }
  }
}
