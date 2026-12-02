# 🤖 MSC AI AGENT (Ollama + Qwen via Google Colab)

แอพพลิเคชัน **AI Agent** บนเครื่องของคุณที่เชื่อมต่อกับ **Ollama + Qwen** ซึ่งรันอยู่บน GPU ของ **Google Colab** (ไม่ต้องใช้การ์ดจอแรงบนเครื่องตัวเอง และไม่ต้องติดตั้ง package เพิ่มเติม)

## ✨ ความสามารถหลัก
- **เชื่อมต่อ Ollama + Qwen จาก Google Colab** ผ่าน Cloudflare Quick Tunnel (ฟรี ไม่ต้องสมัครสมาชิก) หรือ ngrok
- **AI Agent Tool Calling (ReAct Loop)** — เรียกใช้เครื่องมืออัตโนมัติได้หลายขั้นตอน:
  - `get_current_time` — เช็ควันที่และเวลาปัจจุบัน (เขตเวลาไทย)
  - `calculate` — คำนวณสมการคณิตศาสตร์อย่างแม่นยำ
  - `list_workspace_files` / `read_workspace_file` / `write_workspace_file` — อ่าน/สร้าง/แก้ไขไฟล์ในโฟลเดอร์ `agent_workspace/`
  - `fetch_webpage` — ดึงเนื้อหาข้อความจากหน้าเว็บ URL เพื่อนำมาสรุปและวิเคราะห์
- **Streaming Response แบบ Real-time** พร้อมแสดงการ์ดขั้นตอนการทำงานของเครื่องมือและกระบวนการคิด (Reasoning สำหรับ Qwen3)
- **บันทึกประวัติแชทอัตโนมัติ** และส่งออกแชทเป็นไฟล์ Markdown (`.md`) ได้
- **ปรับแต่ง Persona & System Prompt** (ผู้ช่วยทั่วไป, โปรแกรมเมอร์, นักวิเคราะห์ข้อมูล, นักเขียนภาษาไทย)

---

## 🚀 วิธีเริ่มต้นใช้งาน (2 ขั้นตอน)

### ขั้นตอนที่ 1: รัน Ollama + Qwen บน Google Colab
1. เปิด [Google Colab](https://colab.research.google.com/)
2. อัปโหลดไฟล์ `colab/MSC_Ollama_Qwen_Server.ipynb`
3. เปลี่ยน Runtime เป็น GPU: ไปที่ **Runtime → Change runtime type → เลือก T4 GPU → Save**
4. รัน Cell ตั้งแต่ Step 1 ถึง Step 4 (เลือกโมเดล `qwen2.5:7b` หรือ `qwen3:8b`)
5. คัดลอก **Public URL** ที่ได้จาก Step 4 (เช่น `https://xxxx.trycloudflare.com`)

### ขั้นตอนที่ 2: เปิดแอพ MSC AI AGENT บนเครื่องของคุณ
- **วิธีง่ายที่สุด**: ดับเบิลคลิกไฟล์ `start.bat`
- **หรือรันผ่าน Terminal**:
  ```powershell
  node server.js
  ```
- เปิดเบราว์เซอร์ไปที่ `http://localhost:3000`
- วาง **Public URL** จาก Colab ในช่องด้านบนแล้วกดปุ่ม **เชื่อมต่อ** — ระบบจะดึงรายชื่อโมเดล Qwen จาก Colab มาให้เลือกโดยอัตโนมัติ

---

## 📁 โครงสร้างโปรเจกต์
- `colab/MSC_Ollama_Qwen_Server.ipynb` — โน้ตบุ๊กสำหรับรัน Ollama + Qwen บน Google Colab
- `server.js` — Backend HTTP/SSE Server และ Agentic Loop
- `agent/tools.js` — เครื่องมือของ AI Agent (เวลา, เครื่องคิดเลข, จัดการไฟล์, ดึงหน้าเว็บ)
- `public/` — หน้าเว็บ UI ของ MSC AI AGENT (`index.html`, `style.css`, `app.js`)
- `agent_workspace/` — โฟลเดอร์สำหรับไฟล์ที่ Agent สร้างหรือแก้ไข
- `data/` — เก็บการตั้งค่าและประวัติแชท (`config.json`, `chats.json`)
- `start.bat` — ตัวเปิดแอพแบบคลิกเดียวสำหรับ Windows
