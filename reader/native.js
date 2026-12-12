import { mount } from './core.js';

const source = JSON.parse(decodeURIComponent(location.hash.slice(1)));
const bridge = window.ReactNativeWebView ?? window.chrome.webview;
const send = data => bridge.postMessage(JSON.stringify(data));
const size = source.size;
const file = {
  size, name: source.filename, type: '',
  slice(start = 0, end = size) {
    start = Math.max(0, start < 0 ? size + start : start);
    end = Math.min(size, end < 0 ? size + end : end);
    return {
      async arrayBuffer() {
        const result = new Uint8Array(Math.max(0, end - start));
        for (let offset = start; offset < end; offset += 524288) {
          const limit = Math.min(offset + 524288, end);
          const response = await fetch('/sources/' + source.id, {
            headers: { Range: 'bytes=' + offset + '-' + (limit - 1) },
          });
          if (response.status !== 206) throw Error('无法读取资料片段');
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length !== limit - offset) throw Error('资料片段不完整');
          result.set(bytes, offset - start);
        }
        return result.buffer;
      },
    };
  },
  // zip.js uses this for small archives whose directory fits in the first chunk.
  arrayBuffer() {
    if (size > 524288) throw Error('资料需分段读取');
    return this.slice().arrayBuffer();
  },
};
mount(document.querySelector('#reader'), file, source,
  (page, percent, location) => send({ page, percent, location }),
  () => send({ exit: true }));
