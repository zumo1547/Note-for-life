// Local-only Ollama connector. No API key is stored or sent to this project.
const DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'openthai/openthai2.0-qwen3.8-27b';
export async function summarizeWithOllama(source, selectedPoints, onProgress = () => {}, options = {}) {
  const endpoint = String(options.endpoint || DEFAULT_ENDPOINT).replace(/\/$/, '');
  const language = options.language === 'en' ? 'en' : 'th';
  onProgress(language === 'en' ? `Connecting to Ollama (${options.model || DEFAULT_MODEL})…` : `กำลังเชื่อม Ollama (${options.model || DEFAULT_MODEL})...`);
  const controller = new AbortController();
  // Large local models need much longer than a connection timeout to generate a summary.
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 120000);
  const response = await fetch(`${endpoint}/api/chat`, { signal: controller.signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    model: options.model || DEFAULT_MODEL, stream: false, messages: [
      { role: 'system', content: language === 'en'
        ? 'You are a careful study-note editor. Write the entire answer in clear, natural English. Use only facts in the supplied source. Do not invent details. Keep names, numbers, and technical terms accurate. If the source is incomplete or unclear, say so briefly.'
        : 'คุณเป็นผู้ช่วยทำโน้ตที่รอบคอบ เขียนภาษาไทยให้เป็นธรรมชาติ อ่านง่าย ใช้ข้อมูลจากต้นฉบับเท่านั้น ห้ามแต่งข้อเท็จจริง คงชื่อ ตัวเลข และศัพท์วิชาการให้ถูกต้อง หากต้นฉบับไม่ชัดให้บอกสั้น ๆ ตามตรง' },
      { role: 'user', content: language === 'en'
        ? `Create a short opening sentence followed by 3–6 useful bullet points. Explain each point briefly, avoid repetition, and keep the wording easy to scan. Answer only in English.\n\nSource:\n${String(source).slice(0, 12000)}\n\nInitial key points:\n${String(selectedPoints || '').slice(0, 3500)}`
        : `เขียนประโยคเกริ่นสั้น ๆ แล้วสรุปเป็นหัวข้อ 3–6 ข้อ อธิบายแต่ละข้อให้เข้าใจง่าย ไม่ซ้ำกัน และอ่านกวาดตาได้เร็ว ตอบเป็นภาษาไทยเท่านั้น\n\nต้นฉบับ:\n${String(source).slice(0, 12000)}\n\nประเด็นเบื้องต้น:\n${String(selectedPoints || '').slice(0, 3500)}` }
    ], options: { temperature: 0.2, num_ctx: 8192, num_predict: 850 }
  }) }).finally(() => clearTimeout(timeout));
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
  const data = await response.json(), content = data?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('Ollama ไม่ส่งสรุปกลับมา');
  onProgress(language === 'en' ? 'Ollama summary is ready' : 'Ollama สรุปเสร็จแล้ว'); return content.trim();
}
export { DEFAULT_ENDPOINT, DEFAULT_MODEL };
