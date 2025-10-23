// Enhanced Configuration for WhatsApp AI Bot
// Copy this file to .env and fill in your API keys

module.exports = {
  // Required: Gemini AI API Key
  GEMINI_API_KEY: 'your_gemini_api_key_here',
  
  // Optional: SearXNG Configuration
  SEARXNG_URL: 'https://searx.be', // Custom SearXNG instance
  AUTH_USERNAME: '', // Username for SearXNG (if required)
  AUTH_PASSWORD: '', // Password for SearXNG (if required)
  
  // Optional: Enhanced Search APIs (for removing limitations)
  SERPAPI_KEY: '', // SerpAPI key for Google search (https://serpapi.com/)
  RAPIDAPI_KEY: '', // RapidAPI key for Google search (https://rapidapi.com/)
  
  // Optional: Additional Search APIs
  BRAVE_API_KEY: '', // Brave Search API key
  BING_API_KEY: '', // Bing Search API key
  
  // Optional: Rate Limiting Configuration
  MAX_REQUESTS_PER_MINUTE: 60, // Rate limiting
  RETRY_ATTEMPTS: 3, // Number of retry attempts
  RETRY_DELAY: 1000, // Delay between retries in milliseconds
  
  // Optional: Content Processing Limits (set to 0 for unlimited)
  MAX_DOCUMENT_SIZE: 0, // Maximum document size in characters (0 = unlimited)
  MAX_WEBPAGE_SIZE: 0, // Maximum webpage content size (0 = unlimited)
  MAX_SEARCH_RESULTS: 10, // Maximum search results to return
  
  // Optional: Advanced Features
  ENABLE_VOICE_PROCESSING: true, // Enable voice message processing
  ENABLE_DOCUMENT_PROCESSING: true, // Enable document upload and processing
  ENABLE_WEB_SEARCH: true, // Enable web search functionality
  ENABLE_PDF_SEARCH: true, // Enable PDF-based search
  
  // Optional: Logging Configuration
  LOG_LEVEL: 'info', // debug, info, warn, error
  ENABLE_DETAILED_LOGGING: true, // Enable detailed request/response logging
};

/*
🔧 API Key Setup Instructions:

1. GEMINI_API_KEY (Required):
   - Get from: https://makersuite.google.com/app/apikey
   - Required for AI responses

2. SERPAPI_KEY (Optional - for better Google search):
   - Get from: https://serpapi.com/
   - Provides real Google search results
   - Free tier: 100 searches/month

3. RAPIDAPI_KEY (Optional - for alternative Google search):
   - Get from: https://rapidapi.com/
   - Alternative Google search API
   - Free tier available

4. BRAVE_API_KEY (Optional - for Brave search):
   - Get from: https://api.search.brave.com/
   - Privacy-focused search results

5. BING_API_KEY (Optional - for Bing search):
   - Get from: https://www.microsoft.com/en-us/bing/apis/bing-web-search-api
   - Microsoft's search API

💡 Benefits of adding API keys:
- ✅ Real search results instead of simulated ones
- ✅ No character limits on content processing
- ✅ Better reliability and faster responses
- ✅ Multiple search engine fallbacks
- ✅ Enhanced error handling and retry logic

🚀 To use this configuration:
1. Copy this file to .env
2. Fill in your API keys
3. Restart the bot
4. Enjoy unlimited features!
*/ 