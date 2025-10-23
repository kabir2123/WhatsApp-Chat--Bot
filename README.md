# WhatsApp AI Bot with Advanced Document Analysis

A powerful WhatsApp bot that combines Gemini AI, multi-document PDF/text analysis with OCR, semantic search via Chroma DB, web search, voice processing, and image analysis.

## 🚀 Features

### 🤖 AI & Search
- **Smart AI Responses:** Get intelligent answers using Gemini AI
- **Web Search:** Search the web using DuckDuckGo
- **Multi-Source Intelligence:** Combines document knowledge, web search, and AI knowledge

### 📄 Document Processing
- **Multi-Format Support:** PDF, TXT, MD, JSON, CSV, HTML, and code files
- **OCR for Scanned PDFs:** Automatic OCR fallback for image-based PDFs
- **Large Document Handling:** Chunks and indexes documents up to 26MB+
- **Semantic Search:** Uses embeddings for intelligent document retrieval
- **Document Context Switching:** Focus on specific documents with `!use` command

### 🖼️ Image & Voice
- **Image OCR:** Send images to extract text and get descriptions
- **Voice Processing:** Send voice messages for AI transcription and response
- **Audio Analysis:** Processes audio messages with Gemini

### 💾 Vector Database
- **Chroma Integration:** Persistent vector storage for document chunks
- **Semantic Retrieval:** Finds most relevant document passages for queries
- **Scalable Indexing:** Handles large document collections efficiently

## 🛠️ Setup

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Configuration
Copy `1.env` to `.env` and configure:

```bash
# Required
GEMINI_API_KEY=your_gemini_api_key_here

# Chroma Vector Database (Optional but recommended)
CHROMA_URL=http://localhost:8000
CHROMA_COLLECTION=whatsapp_docs

# Document Processing
DOCUMENT_CHUNK_SIZE=2000
MAX_EMBED_CHUNKS=300
RETRIEVAL_TOP_K=12
MAX_SUMMARY_CHUNKS=20
MAX_DOCUMENT_SIZE=8000

# OCR Settings
MAX_OCR_PAGES=8
OCR_MODEL=gemini-2.0-flash-exp
OCR_MIN_LENGTH=500

# Features
ENABLE_VOICE_PROCESSING=true
ENABLE_DOCUMENT_PROCESSING=true
ENABLE_WEB_SEARCH=true
```

### 3. Start Chroma DB (Optional)
For persistent vector storage:

**Docker:**
```bash
docker run -p 8000:8000 chromadb/chroma:latest
```

**Python:**
```bash
pip install chromadb
chroma run --host 0.0.0.0 --port 8000
```

### 4. Run the Bot
```bash
node bot.mjs
```

Scan the QR code with WhatsApp to connect.

## 📋 Commands Reference

### 🤖 AI Commands
| Command | Description | Example |
|---------|-------------|---------|
| `!ai <question>` | Ask anything - combines all sources | `!ai What is machine learning?` |
| `!search <query>` | Web search only | `!search latest AI news` |

### 📄 Document Management
| Command | Description | Example |
|---------|-------------|---------|
| `!docs` | List all uploaded documents | `!docs` |
| `!use <index\|name>` | Set active document for this chat | `!use 2` or `!use report.pdf` |
| `!context` | Show current active document | `!context` |
| `!resetcontext` | Clear active document (search all) | `!resetcontext` |
| `!clear` | Clear all uploaded documents | `!clear` |

### 🖼️ Media Processing
| Action | Description | What happens |
|--------|-------------|--------------|
| **Send PDF/TXT file** | Upload document for analysis | Extracts text, OCR if needed, indexes chunks |
| **Send image** | OCR and describe image | Extracts text, lists URLs, describes content |
| **Send voice message** | Transcribe and respond | Converts speech to text, provides AI response |

### 📚 Help
| Command | Description |
|---------|-------------|
| `!help` | Show complete help guide |

## 🎯 Usage Examples

### Document Analysis Workflow
```
1. Upload: cybersecurity.pdf, ml-guide.pdf, python.pdf
2. !docs (see document list with indices)
3. !use 2 (focus on ML guide)
4. !ai Explain neural networks (gets ML-specific answers)
5. !resetcontext (clear focus)
6. !ai What is Python? (searches all documents)
```

### Image Processing
```
Send: Screenshot of a document
Bot replies: "🖼️ Image Analysis

Extracted text: [OCR text here]
URLs found: [any links detected]
Description: [brief description of content]"
```

### Voice Processing
```
Send: Voice message asking "What is quantum computing?"
Bot replies: "🎤 Audio Response from Gemini:

[AI response about quantum computing]"
```

## 🔧 Advanced Features

### Document Context Switching
When you have multiple documents, use `!use` to focus on one:

**Without context switching:**
- Upload: `cybersecurity.pdf`, `ml-guide.pdf`, `python.pdf`
- Ask: `!ai What is deep learning?`
- Bot searches all 3 documents (might mix information)

**With context switching:**
- `!use 2` (sets ML guide as active)
- Ask: `!ai What is deep learning?`
- Bot searches **only** the ML guide for focused answers

### OCR for Scanned PDFs
The bot automatically detects when a PDF has little extractable text and uses OCR:

1. **Text PDF:** Normal text extraction
2. **Scanned PDF:** OCR via Gemini (up to 8 pages by default)
3. **Mixed PDF:** Uses best available text (parsed + OCR)

### Semantic Search with Chroma
- Documents are chunked and embedded using `text-embedding-004`
- Queries find the most semantically relevant passages
- Results are ranked by similarity score
- Only top-K most relevant chunks are sent to Gemini

## ⚙️ Configuration Options

### Document Processing
- `DOCUMENT_CHUNK_SIZE`: Characters per chunk (default: 2000)
- `MAX_EMBED_CHUNKS`: Max chunks to embed per document (default: 300)
- `RETRIEVAL_TOP_K`: Top K chunks to retrieve for queries (default: 12)
- `MAX_SUMMARY_CHUNKS`: Max chunks to summarize (default: 20)

### OCR Settings
- `MAX_OCR_PAGES`: Max pages to OCR per PDF (default: 8)
- `OCR_MODEL`: Gemini model for OCR (default: gemini-2.0-flash-exp)
- `OCR_MIN_LENGTH`: Min text length to trigger OCR (default: 500)

### Chroma Database
- `CHROMA_URL`: Chroma server URL (default: http://localhost:8000)
- `CHROMA_COLLECTION`: Collection name (default: whatsapp_docs)

## 🚨 Troubleshooting

### Common Issues

**Bot not responding to images:**
- Check if `OCR_MODEL` is set correctly
- Ensure Gemini API key is valid

**Document upload fails:**
- Check file format (PDF, TXT, etc.)
- Ensure file isn't corrupted
- Check `MAX_DOCUMENT_SIZE` setting

**Chroma connection fails:**
- Ensure Chroma server is running
- Check `CHROMA_URL` in .env
- Bot will fall back to in-memory storage

**Large PDFs timeout:**
- Reduce `MAX_OCR_PAGES` or `MAX_EMBED_CHUNKS`
- Increase `OCR_MIN_LENGTH` to skip OCR for text PDFs

### Performance Tuning

**For faster responses:**
- Reduce `RETRIEVAL_TOP_K` (e.g., 6)
- Reduce `MAX_EMBED_CHUNKS` (e.g., 150)
- Use Chroma for persistent storage

**For better accuracy:**
- Increase `RETRIEVAL_TOP_K` (e.g., 20)
- Increase `MAX_EMBED_CHUNKS` (e.g., 500)
- Increase `MAX_OCR_PAGES` (e.g., 15)

## 📦 Requirements

- Node.js v18+
- WhatsApp account
- Gemini API key (from [Google MakerSuite](https://makersuite.google.com/app/apikey))
- Chroma DB (optional, for persistent storage)

## 📄 License

ISC

## 👨‍💻 Author

Kabir