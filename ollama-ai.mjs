// Local-only Ollama connector. No API key is stored or sent to this project.
const DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'openthai/openthai2.0-qwen3.8-27b';
export async function summarizeWithOllama(source, selectedPoints, onProgress = () => {}, options = {}) {
  const endpoint = String(options.endpoint || DEFAULT_ENDPOINT).replace(/\/$/, '');
  onProgress(`กำลังเชื่อม Ollama (${options.model || DEFAULT_MODEL})...`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  const response = await fetch(`${endpoint}/api/chat`, { signal: controller.signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    model: options.model || DEFAULT_MODEL, stream: false, messages: [
      { role: 'system', content: 'คุณเป็นผู้ช่วยสรุปภาษาไทย เขียนเป็นธรรมชาติ อ่านง่าย ใช้ข้อมูลที่ให้เท่านั้น ห้ามแต่งข้อเท็จจริง ตรวจสระและวรรณยุกต์ และอย่าเว้นวรรคแยกคำไทยทุกคำ' },
      { role: 'user', content: `สรุปเนื้อหานี้เป็นเกริ่นสั้น ๆ และหัวข้อ 3-6 ข้อ พร้อมคำอธิบายสั้น ๆ\n\nต้นฉบับ:\n${String(source).slice(0, 12000)}\n\nประเด็นเบื้องต้น:\n${String(selectedPoints || '').slice(0, 3500)}` }
    ], options: { temperature: 0.2 }
  }) }).finally(() => clearTimeout(timeout));
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
  const data = await response.json(), content = data?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('Ollama ไม่ส่งสรุปกลับมา');
  onProgress('Ollama สรุปภาษาไทยเสร็จแล้ว'); return content.trim();
}
export { DEFAULT_ENDPOINT, DEFAULT_MODEL };
