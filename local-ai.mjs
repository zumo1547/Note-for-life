// Runs a multilingual model in the user's browser. No API key or note upload.
// 1.5B is still free and runs locally, but follows Thai instructions better than the tiny model.
const MODEL_IDS = [
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  'Qwen2.5-0.5B-Instruct-q4f16_1-MLC'
];
let enginePromise;
let engineModel = '';

export function canUseLocalAi() {
  return Boolean(globalThis.navigator?.gpu);
}

async function getEngine(onProgress, language = 'th') {
  const en = language === 'en';
  if (!canUseLocalAi()) throw new Error(en ? 'This browser does not support WebGPU' : 'เบราว์เซอร์นี้ไม่รองรับ WebGPU');
  if (!enginePromise) {
    enginePromise = (async () => {
      const { CreateMLCEngine } = await import('./vendor/webllm.mjs');
      let lastError;
      for (const modelId of MODEL_IDS) {
        try {
          onProgress(en ? `Preparing the on-device AI (${modelId.includes('1.5B') ? 'quality mode' : 'light mode'})…` : `กำลังเตรียม AI ในเครื่อง (${modelId.includes('1.5B') ? 'โหมดคุณภาพ' : 'โหมดเบา'})...`);
          const engine = await CreateMLCEngine(modelId, {
            initProgressCallback(progress) {
              const percent = Number.isFinite(progress.progress)
                ? Math.round(progress.progress * 100) : null;
              onProgress(percent === null
                ? (en ? 'Preparing the AI model…' : 'กำลังเตรียมโมเดล AI...')
                : (en ? `Downloading or loading the AI model ${percent}%` : `กำลังดาวน์โหลด/เปิดโมเดล AI ${percent}%`));
            }
          });
          engineModel = modelId;
          return engine;
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error('เปิดโมเดล AI ไม่สำเร็จ');
    })().catch(error => { enginePromise = null; throw error; });
  }
  return enginePromise;
}

export async function summarizeOnDevice(source, selectedPoints, onProgress = () => {}, options = {}) {
  const language = options.language === 'en' ? 'en' : 'th';
  const engine = await getEngine(onProgress, language);
  onProgress(language === 'en' ? 'Writing the summary on this device…' : 'AI กำลังเขียนสรุปภาษาไทยในเครื่อง...');
  const excerpts = source.length < 3200 ? source : source.slice(0, 1200);
  const points = String(selectedPoints || '').slice(0, 2100);
  const style = {
    study: language === 'en' ? 'Make this useful for studying: include key terms, meanings, contrasts, and what to remember.' : 'จัดเป็นสรุปสำหรับอ่านสอบ: คำสำคัญ ความหมาย ความแตกต่าง และสิ่งที่ควรจำ',
    work: language === 'en' ? 'Make this a work summary: actions, findings, steps, and follow-ups.' : 'จัดเป็นสรุปงาน: สิ่งที่ทำ ข้อค้นพบ ขั้นตอน และสิ่งที่ต้องทำต่อ',
    explain: language === 'en' ? 'Explain it like a helpful classmate, using simple words and examples only when the source provides them.' : 'อธิบายเหมือนเพื่อนเล่า: ใช้คำง่าย ยกตัวอย่างจากต้นฉบับเมื่อมี และเชื่อมเหตุผลให้เห็นภาพ'
  }[options.style] || (language === 'en' ? 'Make the notes clear and easy to review.' : 'จัดเป็นสรุปอ่านง่าย');
  const title = options.title ? `${language === 'en' ? 'Note title' : 'ชื่อโน้ต'}: ${options.title}\n` : '';
  const systemPrompt = language === 'en'
    ? 'You create accurate, easy-to-read study notes in natural English. Use only the supplied text. Never invent names, numbers, causes, or conclusions. Preserve important technical terms. If the provided excerpts do not support a claim, leave it out. Keep paragraphs short and do not repeat the same idea.'
    : 'คุณเป็นผู้ช่วยทำโน้ตภาษาไทยที่แม่นยำและอ่านง่าย เขียนเหมือนคนไทยอธิบายให้เพื่อนฟัง ใช้เฉพาะข้อมูลที่ได้รับ ห้ามแต่งชื่อ ตัวเลข เหตุผล หรือข้อสรุป เว้นวรรคภาษาไทยตามธรรมชาติ คงศัพท์วิชาการสำคัญไว้ หากข้อมูลไม่พอให้ตัดประเด็นนั้นออก ใช้ประโยคสั้นและไม่พูดซ้ำ';
  const formatPrompt = language === 'en'
    ? 'Start with one short overview sentence, then write 3–6 concise bullet points. Each bullet should state one key idea and a brief explanation. Use plain English and answer only in English.'
    : 'เริ่มด้วยประโยคเกริ่นสั้น ๆ 1 ประโยค แล้วตามด้วยหัวข้อย่อย 3–6 ข้อ แต่ละข้อมีใจความและคำอธิบายสั้น ๆ ห้ามใส่เครื่องหมายแปลก ๆ หรือ bullet ซ้อนกัน';
  const reply = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `${style}\n${formatPrompt}\n\n${title}${language === 'en' ? 'Beginning of the source' : 'ช่วงต้นของต้นฉบับ'}:\n${excerpts}\n\n${language === 'en' ? 'Key points selected across the document' : 'ประเด็นที่คัดจากส่วนต่าง ๆ ของเอกสาร'}:\n${points}` }
    ],
    temperature: 0.2,
    max_tokens: 700
  });
  const content = reply.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('โมเดลไม่ส่งสรุปกลับมา');
  return content.trim();
}
