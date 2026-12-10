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

async function getEngine(onProgress) {
  if (!canUseLocalAi()) throw new Error('เบราว์เซอร์นี้ไม่รองรับ WebGPU');
  if (!enginePromise) {
    enginePromise = (async () => {
      const { CreateMLCEngine } = await import('./vendor/webllm.mjs');
      let lastError;
      for (const modelId of MODEL_IDS) {
        try {
          onProgress(`กำลังเตรียม AI ในเครื่อง (${modelId.includes('1.5B') ? 'โหมดคุณภาพ' : 'โหมดเบา'})...`);
          const engine = await CreateMLCEngine(modelId, {
            initProgressCallback(progress) {
              const percent = Number.isFinite(progress.progress)
                ? Math.round(progress.progress * 100) : null;
              onProgress(percent === null ? 'กำลังเตรียมโมเดล AI...' : `กำลังดาวน์โหลด/เปิดโมเดล AI ${percent}%`);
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
  const engine = await getEngine(onProgress);
  onProgress('AI กำลังเขียนสรุปภาษาไทยในเครื่อง...');
  const excerpts = source.length < 3200 ? source : source.slice(0, 1200);
  const points = selectedPoints.slice(0, 2100);
  const style = {
    study: 'จัดเป็นสรุปสำหรับอ่านสอบ: คำสำคัญ ความหมาย ความแตกต่าง และสิ่งที่ควรจำ',
    work: 'จัดเป็นสรุปงาน: สิ่งที่ทำ ข้อค้นพบ ขั้นตอน และสิ่งที่ต้องทำต่อ',
    explain: 'อธิบายเหมือนเพื่อนเล่า: ใช้คำง่าย ยกตัวอย่างจากต้นฉบับเมื่อมี และเชื่อมเหตุผลให้เห็นภาพ'
  }[options.style] || 'จัดเป็นสรุปอ่านง่าย';
  const title = options.title ? `ชื่อโน้ต: ${options.title}\n` : '';
  const reply = await engine.chat.completions.create({
    messages: [
      {
        role: 'system',
        content: 'คุณเป็นผู้ช่วยสรุปภาษาไทยที่ละเอียดและซื่อสัตย์ เขียนเหมือนคนไทยอธิบายให้เพื่อนฟัง ใช้ประโยคสั้น อ่านลื่น และเว้นวรรคตามธรรมชาติของภาษาไทย (ไม่แยกคำไทยทุกคำด้วยช่องว่าง) ใช้คำเชื่อมให้เห็นเหตุผล ไม่ใช้ภาษาราชการเกินจำเป็น ไม่ขึ้นต้นทุกบรรทัดด้วยคำว่า “สรุป” ใช้เฉพาะข้อมูลที่ได้รับ ห้ามแต่งตัวเลข ชื่อ หรือข้อเท็จจริง ถ้าข้อมูลไม่พอให้บอกตรง ๆ คงศัพท์วิชาการภาษาอังกฤษไว้ในวงเล็บเมื่อจำเป็น ตรวจคำสะกดและสระวรรณยุกต์ไทยให้ถูกก่อนตอบ'
      },
      {
        role: 'user',
        content: `${style}\nเริ่มด้วยประโยคเกริ่นสั้น ๆ 1 ประโยค แล้วตามด้วยหัวข้อย่อย 3-6 ข้อ แต่ละข้อมีใจความและคำอธิบายสั้น ๆ ห้ามใส่เครื่องหมายแปลก ๆ หรือ bullet ซ้อนกัน\n\n${title}ช่วงต้นของต้นฉบับ:\n${excerpts}\n\nประเด็นที่คัดจากส่วนต่าง ๆ ของเอกสาร:\n${points}`
      }
    ],
    temperature: 0.2,
    max_tokens: 700
  });
  const content = reply.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('โมเดลไม่ส่งสรุปกลับมา');
  return content.trim();
}
