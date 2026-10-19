// AudioWorklet: hands raw microphone samples (Float32, mono) to the page for local
// transcription, in ~21 ms blocks so the main thread sees ~47 messages a second.
const BLOCK = 1024;

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(BLOCK);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      let offset = 0;
      while (offset < channel.length) {
        const take = Math.min(BLOCK - this.filled, channel.length - offset);
        this.buffer.set(channel.subarray(offset, offset + take), this.filled);
        this.filled += take;
        offset += take;
        if (this.filled === BLOCK) {
          this.port.postMessage(this.buffer, [this.buffer.buffer]);
          this.buffer = new Float32Array(BLOCK);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
