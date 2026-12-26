# 건너뛴 시험 (SKIPPED-TESTS)

이 문서는 전체 시험의 결과 파일에서 생성한다(`node scripts/skipped-tests.mjs --write`). 손으로 고치지 않는다.

- 돌지 않은 시험: 1073건 (서로 다른 시험 1069개, 파일과 이유 묶음 83개). 한 시험 파일이 여러 시험 묶음에 속하면 묶음마다 한 번씩 세고, 목록에는 "(N번)"으로 적는다.
- 기준선(상류 pi 를 고정 커밋에서 같은 조건으로 돌린 것)에서도 돌지 않은 시험: 1072건
- 기준선에서는 돌았는데 여기서는 돌지 않은 시험: 1건. 그 가운데 바깥 네트워크가 필요해서 뺀 것 1건, 그 밖 0건.
- 이유를 찾지 못한 시험: 0건

이유는 각 시험 파일에 적힌 건너뛰기 조건을 그대로 옮긴 것이다. 대부분은 실제 서비스 키가 있어야 도는 시험(`skipIf(!process.env....)`)과 다른 운영체제용 시험이다. 우리가 더한 건너뜀은 없다.

### `packages/ai/test/abort.test.ts` (43)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_OAUTH_TOKEN) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!openaiCodexToken) ; skipIf(!hasBedrockCredentials())

- AI Providers Abort Tests Amazon Bedrock Provider Abort should abort mid-stream
- AI Providers Abort Tests Amazon Bedrock Provider Abort should handle abort then new message
- AI Providers Abort Tests Amazon Bedrock Provider Abort should handle immediate abort
- AI Providers Abort Tests Anthropic Provider Abort should abort mid-stream
- AI Providers Abort Tests Anthropic Provider Abort should handle immediate abort
- AI Providers Abort Tests Azure OpenAI Responses Provider Abort should abort mid-stream
- AI Providers Abort Tests Azure OpenAI Responses Provider Abort should handle immediate abort
- AI Providers Abort Tests Baseten Provider Abort should abort mid-stream
- AI Providers Abort Tests Baseten Provider Abort should handle immediate abort
- AI Providers Abort Tests Google Provider Abort should abort mid-stream
- AI Providers Abort Tests Google Provider Abort should handle immediate abort
- AI Providers Abort Tests Kimi For Coding Provider Abort should abort mid-stream
- AI Providers Abort Tests Kimi For Coding Provider Abort should handle immediate abort
- AI Providers Abort Tests MiniMax Provider Abort should abort mid-stream
- AI Providers Abort Tests MiniMax Provider Abort should handle immediate abort
- AI Providers Abort Tests Mistral Provider Abort should abort mid-stream
- AI Providers Abort Tests Mistral Provider Abort should handle immediate abort
- AI Providers Abort Tests OpenAI Codex Provider Abort should abort mid-stream
- AI Providers Abort Tests OpenAI Codex Provider Abort should handle immediate abort
- AI Providers Abort Tests OpenAI Completions Provider Abort should abort mid-stream
- AI Providers Abort Tests OpenAI Completions Provider Abort should handle immediate abort
- AI Providers Abort Tests OpenAI Responses Provider Abort should abort mid-stream
- AI Providers Abort Tests OpenAI Responses Provider Abort should handle immediate abort
- AI Providers Abort Tests Qwen Token Plan (CN) Provider Abort should abort mid-stream
- AI Providers Abort Tests Qwen Token Plan (CN) Provider Abort should handle immediate abort
- AI Providers Abort Tests Qwen Token Plan Individual (CN) Provider Abort should abort mid-stream
- AI Providers Abort Tests Qwen Token Plan Individual (CN) Provider Abort should handle immediate abort
- AI Providers Abort Tests Qwen Token Plan Individual Provider Abort should abort mid-stream
- AI Providers Abort Tests Qwen Token Plan Individual Provider Abort should handle immediate abort
- AI Providers Abort Tests Qwen Token Plan Provider Abort should abort mid-stream
- AI Providers Abort Tests Qwen Token Plan Provider Abort should handle immediate abort
- AI Providers Abort Tests Together AI Provider Abort should abort mid-stream
- AI Providers Abort Tests Together AI Provider Abort should handle immediate abort
- AI Providers Abort Tests Vercel AI Gateway Provider Abort should abort mid-stream
- AI Providers Abort Tests Vercel AI Gateway Provider Abort should handle immediate abort
- AI Providers Abort Tests Xiaomi MiMo (API billing) Provider Abort should abort mid-stream
- AI Providers Abort Tests Xiaomi MiMo (API billing) Provider Abort should handle immediate abort
- AI Providers Abort Tests Xiaomi MiMo Token Plan (AMS) Provider Abort should abort mid-stream
- AI Providers Abort Tests Xiaomi MiMo Token Plan (AMS) Provider Abort should handle immediate abort
- AI Providers Abort Tests Xiaomi MiMo Token Plan (CN) Provider Abort should abort mid-stream
- AI Providers Abort Tests Xiaomi MiMo Token Plan (CN) Provider Abort should handle immediate abort
- AI Providers Abort Tests Xiaomi MiMo Token Plan (SGP) Provider Abort should abort mid-stream
- AI Providers Abort Tests Xiaomi MiMo Token Plan (SGP) Provider Abort should handle immediate abort

### `packages/ai/test/anthropic-eager-tool-input-e2e.test.ts` (19)

이유: skipIf(!testCase.apiKey)

- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe anthropic/claude-haiku-4-5 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe cloudflare-ai-gateway/claude-haiku-4-5 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe github-copilot/claude-sonnet-4.6 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe minimax-cn/MiniMax-M3.1-Flash accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe minimax/DeepSeek-Flash accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe opencode-go/claude-haiku-5-5 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe opencode/claude-haiku-4-5 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe openrouter/anthropic/claude-haiku-4.5 accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E forced eager_input_streaming probe vercel-ai-gateway/anthropic/claude-haiku-4.5-batch accepts forced eager_input_streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings anthropic/claude-haiku-4-5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings cloudflare-ai-gateway/claude-haiku-4-5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings fireworks/accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings github-copilot/claude-haiku-4.5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings minimax-cn/MiniMax-M3.1-Flash accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings minimax/DeepSeek-Flash accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings opencode-go/claude-haiku-5-5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings opencode/claude-haiku-4-5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings openrouter/anthropic/claude-haiku-4.5 accepts configured tool streaming
- Anthropic Messages eager tool input streaming E2E generated compatibility settings vercel-ai-gateway/anthropic/claude-haiku-4.5-batch accepts configured tool streaming

### `packages/ai/test/anthropic-long-cache-retention-e2e.test.ts` (10)

이유: skipIf(!testCase.apiKey)

- Anthropic Messages long cache retention E2E forced long cache retention probe anthropic/claude-haiku-4-5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe cloudflare-ai-gateway/claude-haiku-4-5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe fireworks/accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe github-copilot/claude-haiku-4.5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe minimax-cn/MiniMax-M3.1-Flash accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe minimax/DeepSeek-Flash accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe opencode-go/claude-haiku-5-5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe opencode/claude-haiku-4-5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe openrouter/anthropic/claude-haiku-4.5 accepts long cache retention
- Anthropic Messages long cache retention E2E forced long cache retention probe vercel-ai-gateway/anthropic/claude-haiku-4.5-batch accepts long cache retention

### `packages/ai/test/anthropic-opus-4-8-smoke.test.ts` (1)

이유: skipIf(!process.env.ANTHROPIC_API_KEY)

- Anthropic Opus 4.8 smoke streams Claude Opus 4.8 with reasoning enabled

### `packages/ai/test/anthropic-thinking-binding-e2e.test.ts` (1)

이유: skipIf(!enabled)

- Anthropic thinking binding conformance replays managed effort markers required by signed Fable thinking

### `packages/ai/test/anthropic-thinking-disable.test.ts` (1)

이유: skipIf(!process.env.ANTHROPIC_API_KEY)

- Anthropic thinking disable E2E disables thinking for Claude reasoning models

### `packages/ai/test/anthropic-tool-name-normalization.test.ts` (4)

이유: skipIf(!oauthToken)

- Anthropic OAuth tool name normalization should NOT map find to Glob - find is not a CC tool name
- Anthropic OAuth tool name normalization should handle custom tools that don't match any CC tool names
- Anthropic OAuth tool name normalization should handle pi's built-in tools (read, write, edit, bash)
- Anthropic OAuth tool name normalization should normalize user-defined tool matching CC name (todowrite -> TodoWrite -> todowrite)

### `packages/ai/test/bedrock-thinking-payload.test.ts` (1)

이유: skipIf(!hasBedrockCredentials())

- Bedrock Claude max tokens E2E uses the model maxTokens cap instead of Bedrock's 4096-token default for adaptive Claude models

### `packages/ai/test/cache-retention.test.ts` (4)

이유: skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY)

- Cache Retention (PI_CACHE_RETENTION) Anthropic Provider should use 1h cache TTL when PI_CACHE_RETENTION=long
- Cache Retention (PI_CACHE_RETENTION) Anthropic Provider should use default cache TTL (no ttl field) when PI_CACHE_RETENTION is not set
- Cache Retention (PI_CACHE_RETENTION) OpenAI Responses Provider should not set prompt_cache_retention when PI_CACHE_RETENTION is not set
- Cache Retention (PI_CACHE_RETENTION) OpenAI Responses Provider should set prompt_cache_retention to 24h when PI_CACHE_RETENTION=long

### `packages/ai/test/classifier-images-live.test.ts` (14)

이유: skipIf(!process.env.TYPESAFE_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!process.env.OPENCODE_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY)

- Cloudflare Workers AI image classification classifies images with @cf/cloudflare/clef
- Cloudflare Workers AI image classification classifies images with @cf/cloudflare/clef-2
- Cloudflare Workers AI image classification classifies images with @cf/cloudflare/clef-flash
- Cloudflare Workers AI image classification classifies images with @cf/cloudflare/clef-omni
- Cloudflare Workers AI image classification classifies images with typesafe/jev
- Cloudflare Workers AI image classification classifies images with typesafe/jev-1.14.0
- OpenCode Zen image classification classifies images with gemini-decision-1
- OpenCode Zen image classification classifies images with gpt-6-luna-decision
- OpenCode Zen image classification classifies images with jev-1.13
- OpenCode Zen image classification classifies images with jev-1.13-free
- OpenCode Zen image classification classifies images with jev-1.14
- OpenRouter image classification classifies images with cloudflare/clef-flash
- OpenRouter image classification classifies images with typesafe/jev-1.14
- TypeSafe image classification classifies images with jev-latest

### `packages/ai/test/context-overflow.test.ts` (36)

이유: skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.ANTHROPIC_OAUTH_TOKEN) ; skipIf(!githubCopilotToken) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!openaiCodexToken) ; skipIf(!hasBedrockCredentials()) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY) ; skipIf(!ollamaInstalled) ; skipIf(!lmStudioRunning) ; skipIf(!llamaCppRunning)

- Context overflow error handling Amazon Bedrock claude-sonnet-4-5 - should detect overflow via isContextOverflow
- Context overflow error handling Anthropic (API Key) claude-haiku-4-5 - should detect overflow via isContextOverflow
- Context overflow error handling Anthropic (OAuth) claude-sonnet-4 - should detect overflow via isContextOverflow
- Context overflow error handling Azure OpenAI Responses gpt-4o-mini - should detect overflow via isContextOverflow
- Context overflow error handling Cerebras available model - should detect overflow via isContextOverflow
- Context overflow error handling GitHub Copilot (OAuth) Google model - should detect overflow via isContextOverflow
- Context overflow error handling GitHub Copilot (OAuth) claude-sonnet-4 - should detect overflow via isContextOverflow
- Context overflow error handling Google gemini-2.5-flash - should detect overflow via isContextOverflow
- Context overflow error handling Groq gpt-oss-120b - should detect overflow via isContextOverflow
- Context overflow error handling Hugging Face Kimi-K2.5 - should detect overflow via isContextOverflow
- Context overflow error handling Kimi For Coding kimi-for-coding - should detect overflow via isContextOverflow
- Context overflow error handling LM Studio (local) should detect overflow via isContextOverflow
- Context overflow error handling MiniMax MiniMax-M2.7 - should detect overflow via isContextOverflow
- Context overflow error handling Mistral mistral-medium-latest - should detect overflow via isContextOverflow
- Context overflow error handling Ollama (local) gpt-oss:20b - should detect overflow via isContextOverflow (ollama silently truncates)
- Context overflow error handling OpenAI Codex (OAuth) gpt-5.6-sol - should detect overflow via isContextOverflow
- Context overflow error handling OpenAI Completions gpt-4o-mini - should detect overflow via isContextOverflow
- Context overflow error handling OpenAI Responses gpt-4o - should detect overflow via isContextOverflow
- Context overflow error handling OpenRouter anthropic/claude-sonnet-4.5 via OpenRouter - should detect overflow via isContextOverflow
- Context overflow error handling OpenRouter deepseek/deepseek-v3.2 via OpenRouter - should detect overflow via isContextOverflow
- Context overflow error handling OpenRouter google/gemini-3.8-flash via OpenRouter - should detect overflow via isContextOverflow
- Context overflow error handling OpenRouter meta-llama/llama-4-scout via OpenRouter - should detect overflow via isContextOverflow
- Context overflow error handling OpenRouter mistralai/mistral-large-2512 via OpenRouter - should detect overflow via isContextOverflow
- Context overflow error handling Qwen Token Plan (CN) qwen3.7-max - should detect overflow via isContextOverflow
- Context overflow error handling Qwen Token Plan Individual (CN) qwen3.8-max - should detect overflow via isContextOverflow
- Context overflow error handling Qwen Token Plan Individual qwen3.8-max - should detect overflow via isContextOverflow
- Context overflow error handling Qwen Token Plan qwen3.7-max - should detect overflow via isContextOverflow
- Context overflow error handling Together AI Kimi-K3 - should detect overflow via isContextOverflow
- Context overflow error handling Vercel AI Gateway google/gemini-2.5-flash via AI Gateway - should detect overflow via isContextOverflow
- Context overflow error handling Xiaomi MiMo (API billing) mimo-v2.6-pro - should detect overflow via isContextOverflow
- Context overflow error handling Xiaomi MiMo Token Plan (AMS) mimo-v2.6-pro - should detect overflow via isContextOverflow
- Context overflow error handling Xiaomi MiMo Token Plan (CN) mimo-v2.6-pro - should detect overflow via isContextOverflow
- Context overflow error handling Xiaomi MiMo Token Plan (SGP) mimo-v2.6-pro - should detect overflow via isContextOverflow
- Context overflow error handling llama.cpp (local) should detect overflow via isContextOverflow
- Context overflow error handling xAI grok-4.3 - should detect overflow via isContextOverflow
- Context overflow error handling z.ai glm-5.4 - should detect overflow via isContextOverflow when z.ai reports it

### `packages/ai/test/cross-provider-handoff.test.ts` (2)

이유: skipIf(!hasAnyApiKey())

- Cross-Provider Handoff should handle cross-provider handoffs for each target
- Cross-Provider Handoff should have at least 2 fixtures to test handoffs

### `packages/ai/test/empty.test.ts` (124)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!hasBedrockCredentials()) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken)

- AI Providers Empty Message Tests Amazon Bedrock Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Amazon Bedrock Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Amazon Bedrock Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Amazon Bedrock Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Anthropic OAuth Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Anthropic OAuth Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Anthropic OAuth Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Anthropic OAuth Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Anthropic Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Anthropic Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Anthropic Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Anthropic Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Azure OpenAI Responses Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Azure OpenAI Responses Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Azure OpenAI Responses Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Azure OpenAI Responses Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Baseten Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Baseten Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Baseten Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Baseten Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Cerebras Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Cerebras Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Cerebras Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Cerebras Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Cloudflare AI Gateway Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Cloudflare AI Gateway Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Cloudflare AI Gateway Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Cloudflare AI Gateway Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Cloudflare Workers AI Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Cloudflare Workers AI Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Cloudflare Workers AI Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Cloudflare Workers AI Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-haiku-4.5 - should handle empty assistant message in conversation
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-haiku-4.5 - should handle empty content array
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-haiku-4.5 - should handle empty string content
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-haiku-4.5 - should handle whitespace-only content
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-sonnet-4 - should handle empty assistant message in conversation
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-sonnet-4 - should handle empty content array
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-sonnet-4 - should handle empty string content
- AI Providers Empty Message Tests GitHub Copilot Provider Empty Messages claude-sonnet-4 - should handle whitespace-only content
- AI Providers Empty Message Tests Google Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Google Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Google Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Google Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Groq Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Groq Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Groq Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Groq Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Hugging Face Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Hugging Face Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Hugging Face Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Hugging Face Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Kimi For Coding Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Kimi For Coding Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Kimi For Coding Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Kimi For Coding Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests MiniMax Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests MiniMax Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests MiniMax Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests MiniMax Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Mistral Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Mistral Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Mistral Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Mistral Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests OpenAI Codex Provider Empty Messages gpt-6.1-sol - should handle empty assistant message in conversation
- AI Providers Empty Message Tests OpenAI Codex Provider Empty Messages gpt-6.1-sol - should handle empty content array
- AI Providers Empty Message Tests OpenAI Codex Provider Empty Messages gpt-6.1-sol - should handle empty string content
- AI Providers Empty Message Tests OpenAI Codex Provider Empty Messages gpt-6.1-sol - should handle whitespace-only content
- AI Providers Empty Message Tests OpenAI Completions Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests OpenAI Completions Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests OpenAI Completions Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests OpenAI Completions Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests OpenAI Responses Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests OpenAI Responses Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests OpenAI Responses Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests OpenAI Responses Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Qwen Token Plan (CN) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Qwen Token Plan (CN) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Qwen Token Plan (CN) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Qwen Token Plan (CN) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Qwen Token Plan Individual (CN) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Qwen Token Plan Individual (CN) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Qwen Token Plan Individual (CN) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Qwen Token Plan Individual (CN) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Qwen Token Plan Individual Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Qwen Token Plan Individual Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Qwen Token Plan Individual Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Qwen Token Plan Individual Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Qwen Token Plan Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Qwen Token Plan Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Qwen Token Plan Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Qwen Token Plan Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Together AI Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Together AI Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Together AI Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Together AI Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Vercel AI Gateway Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Vercel AI Gateway Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Vercel AI Gateway Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Vercel AI Gateway Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Xiaomi MiMo (API billing) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Xiaomi MiMo (API billing) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Xiaomi MiMo (API billing) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Xiaomi MiMo (API billing) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (AMS) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (AMS) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (AMS) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (AMS) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (CN) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (CN) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (CN) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (CN) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (SGP) Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (SGP) Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (SGP) Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests Xiaomi MiMo Token Plan (SGP) Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests xAI Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests xAI Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests xAI Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests xAI Provider Empty Messages should handle whitespace-only content
- AI Providers Empty Message Tests zAI Provider Empty Messages should handle empty assistant message in conversation
- AI Providers Empty Message Tests zAI Provider Empty Messages should handle empty content array
- AI Providers Empty Message Tests zAI Provider Empty Messages should handle empty string content
- AI Providers Empty Message Tests zAI Provider Empty Messages should handle whitespace-only content

### `packages/ai/test/google-thinking-disable.test.ts` (8)

이유: skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!vertexOptions) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY)

- Anthropic thinking disable E2E disables thinking for adaptive reasoning models
- Anthropic thinking disable E2E disables thinking for budget-based reasoning models
- Google Vertex thinking disable E2E disables thinking for Gemini 3.x
- Google thinking disable E2E disables thinking for Gemini 2.5
- Google thinking disable E2E disables thinking for Gemini 3.x
- Google thinking disable E2E does not error when thinking is off for Gemini 3.1 Pro
- OpenAI thinking disable E2E disables thinking for Responses reasoning models
- OpenRouter thinking disable E2E disables thinking for Qwen 3.5 reasoning models

### `packages/ai/test/image-tool-result.test.ts` (46)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!hasBedrockCredentials()) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken) ; skip (unconditional in the file)

- Tool Results with Images Amazon Bedrock Provider (claude-sonnet-4-5) should handle tool result with only image
- Tool Results with Images Amazon Bedrock Provider (claude-sonnet-4-5) should handle tool result with text and image
- Tool Results with Images Anthropic OAuth Provider (claude-sonnet-4-6) should handle tool result with only image
- Tool Results with Images Anthropic OAuth Provider (claude-sonnet-4-6) should handle tool result with text and image
- Tool Results with Images Anthropic Provider (claude-haiku-4-5) should handle tool result with only image
- Tool Results with Images Anthropic Provider (claude-haiku-4-5) should handle tool result with text and image
- Tool Results with Images Azure OpenAI Responses Provider (gpt-4o-mini) should handle tool result with only image
- Tool Results with Images Azure OpenAI Responses Provider (gpt-4o-mini) should handle tool result with text and image
- Tool Results with Images GitHub Copilot Provider claude-haiku-4.5 - should handle tool result with only image
- Tool Results with Images GitHub Copilot Provider claude-haiku-4.5 - should handle tool result with text and image
- Tool Results with Images GitHub Copilot Provider claude-sonnet-4 - should handle tool result with only image
- Tool Results with Images GitHub Copilot Provider claude-sonnet-4 - should handle tool result with text and image
- Tool Results with Images Google Provider (gemini-2.5-flash) should handle tool result with only image
- Tool Results with Images Google Provider (gemini-2.5-flash) should handle tool result with text and image
- Tool Results with Images Kimi For Coding Provider (kimi-for-coding) should handle tool result with only image
- Tool Results with Images Kimi For Coding Provider (kimi-for-coding) should handle tool result with text and image
- Tool Results with Images Mistral Provider (ministral-14b-latest) should handle tool result with only image
- Tool Results with Images Mistral Provider (ministral-14b-latest) should handle tool result with text and image
- Tool Results with Images OpenAI Codex Provider gpt-6.1-sol - should handle tool result with only image
- Tool Results with Images OpenAI Codex Provider gpt-6.1-sol - should handle tool result with text and image
- Tool Results with Images OpenAI Completions Provider (gpt-4o-mini) should handle tool result with only image
- Tool Results with Images OpenAI Completions Provider (gpt-4o-mini) should handle tool result with text and image
- Tool Results with Images OpenAI Responses Provider (gpt-5-mini) should handle tool result with only image
- Tool Results with Images OpenAI Responses Provider (gpt-5-mini) should handle tool result with text and image
- Tool Results with Images OpenRouter Provider (glm-4.6v) should handle tool result with only image
- Tool Results with Images OpenRouter Provider (glm-4.6v) should handle tool result with text and image
- Tool Results with Images Qwen Token Plan (CN) Provider (qwen3.7-max) should handle tool result with only image
- Tool Results with Images Qwen Token Plan (CN) Provider (qwen3.7-max) should handle tool result with text and image
- Tool Results with Images Qwen Token Plan Individual (CN) Provider (qwen3.8-max) should handle tool result with only image
- Tool Results with Images Qwen Token Plan Individual (CN) Provider (qwen3.8-max) should handle tool result with text and image
- Tool Results with Images Qwen Token Plan Individual Provider (qwen3.8-max) should handle tool result with only image
- Tool Results with Images Qwen Token Plan Individual Provider (qwen3.8-max) should handle tool result with text and image
- Tool Results with Images Qwen Token Plan Provider (qwen3.7-max) should handle tool result with only image
- Tool Results with Images Qwen Token Plan Provider (qwen3.7-max) should handle tool result with text and image
- Tool Results with Images Together AI Provider (Kimi-K3) should handle tool result with only image
- Tool Results with Images Together AI Provider (Kimi-K3) should handle tool result with text and image
- Tool Results with Images Vercel AI Gateway Provider (google/gemini-2.5-flash) should handle tool result with only image
- Tool Results with Images Vercel AI Gateway Provider (google/gemini-2.5-flash) should handle tool result with text and image
- Tool Results with Images Xiaomi MiMo (API billing) Provider (mimo-v2.6-pro) should handle tool result with only image
- Tool Results with Images Xiaomi MiMo (API billing) Provider (mimo-v2.6-pro) should handle tool result with text and image
- Tool Results with Images Xiaomi MiMo Token Plan (AMS) Provider (mimo-v2.6-pro) should handle tool result with only image
- Tool Results with Images Xiaomi MiMo Token Plan (AMS) Provider (mimo-v2.6-pro) should handle tool result with text and image
- Tool Results with Images Xiaomi MiMo Token Plan (CN) Provider (mimo-v2.6-pro) should handle tool result with only image
- Tool Results with Images Xiaomi MiMo Token Plan (CN) Provider (mimo-v2.6-pro) should handle tool result with text and image
- Tool Results with Images Xiaomi MiMo Token Plan (SGP) Provider (mimo-v2.6-pro) should handle tool result with only image
- Tool Results with Images Xiaomi MiMo Token Plan (SGP) Provider (mimo-v2.6-pro) should handle tool result with text and image

### `packages/ai/test/images.test.ts` (2)

이유: skipIf(!process.env.OPENROUTER_API_KEY)

- Images E2E Tests OpenRouter Images Provider (google/gemini-2.5-flash-image) should generate a basic image
- Images E2E Tests OpenRouter Images Provider (google/gemini-2.5-flash-image) should handle image input

### `packages/ai/test/interleaved-thinking.test.ts` (4)

이유: skipIf(!hasBedrockCredentials()) ; skipIf(!hasAnthropicCredentials)

- Amazon Bedrock interleaved thinking should do interleaved thinking on Claude Opus 4.5
- Amazon Bedrock interleaved thinking should do interleaved thinking on Claude Opus 4.6
- Anthropic interleaved thinking should do interleaved thinking on Claude Opus 4.5
- Anthropic interleaved thinking should do interleaved thinking on Claude Opus 4.6

### `packages/ai/test/openai-codex-cache-affinity-e2e.test.ts` (1)

이유: skipIf(!codexToken)

- openai-codex cache affinity e2e handles SSE requests with aligned cache-affinity identifiers

### `packages/ai/test/openai-reasoning-replay-e2e.test.ts` (3)

이유: skipIf(!target.apiKey)

- 'Codex over SSE' reasoning replay conformance replays reasoning without removals until earlier input is edited
- 'Codex over WebSocket' reasoning replay conformance replays reasoning without removals until earlier input is edited
- 'OpenAI' reasoning replay conformance replays reasoning without removals until earlier input is edited

### `packages/ai/test/openai-responses-cache-affinity-e2e.test.ts` (1)

이유: skipIf(!process.env.OPENAI_API_KEY)

- openai responses cache affinity e2e handles direct OpenAI Responses requests with aligned cache-affinity identifiers

### `packages/ai/test/openai-responses-reasoning-replay-e2e.test.ts` (3)

이유: skipIf(!process.env.OPENAI_API_KEY || !process.env.ANTHROPIC_API_KEY)

- OpenAI Responses reasoning replay e2e handles cross-provider handoff from Anthropic to OpenAI Codex
- OpenAI Responses reasoning replay e2e handles same-provider different-model handoff with tool calls
- OpenAI Responses reasoning replay e2e skips reasoning-only history after an aborted turn

### `packages/ai/test/openai-responses-tool-result-images.test.ts` (4)

이유: skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken)

- Responses API tool result images Azure OpenAI Responses Provider (gpt-4o-mini) should send tool result images in function_call_output
- Responses API tool result images GitHub Copilot Responses Provider (gpt-6-luna) should send tool result images in function_call_output
- Responses API tool result images OpenAI Codex Responses Provider (gpt-6.1-sol) should send tool result images in function_call_output
- Responses API tool result images OpenAI Responses Provider (gpt-5-mini) should send tool result images in function_call_output

### `packages/ai/test/openrouter-cache-write-repro.test.ts` (1)

이유: skipIf(!process.env.OPENROUTER_API_KEY)

- OpenRouter cache_write repro E2E regression: preserves cache_write_tokens on openai-completions stream path

### `packages/ai/test/radius-thinking-replay-e2e.test.ts` (3)

이유: skipIf(!anthropicKey) ; skipIf(!radiusKey)

- replayed Claude thinking stays in context anthropic keeps it (control)
- replayed Claude thinking stays in context radius keeps it
- replayed Claude thinking stays in context radius keeps it when the client supplies the level

### `packages/ai/test/responseid.test.ts` (11)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!isVertexConfigured) ; skipIf(!vertexApiKey) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken)

- responseId E2E Tests Anthropic Provider should expose responseId
- responseId E2E Tests Azure OpenAI Responses Provider should expose responseId
- responseId E2E Tests GitHub Copilot Provider Anthropic path should expose responseId
- responseId E2E Tests GitHub Copilot Provider OpenAI path should expose responseId
- responseId E2E Tests Google Provider should expose responseId
- responseId E2E Tests Google Vertex Provider should expose responseId with ADC
- responseId E2E Tests Google Vertex Provider should expose responseId with API key
- responseId E2E Tests Mistral Provider should expose responseId
- responseId E2E Tests OpenAI Codex Provider should expose responseId
- responseId E2E Tests OpenAI Completions Provider should expose responseId
- responseId E2E Tests OpenAI Responses Provider should expose responseId

### `packages/ai/test/stream.test.ts` (238)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!isVertexConfigured) ; skipIf(!vertexApiKey) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!process.env.DEEPSEEK_API_KEY) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials() || !process.env.OPENAI_API_KEY) ; skipIf(!hasCloudflareAiGatewayCredentials() || !process.env.ANTHROPIC_API_KEY || gatewayAnthropic === undefined,) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.NVIDIA_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.META_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.ANT_LING_API_KEY) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken) ; skipIf(!hasBedrockCredentials()) ; skipIf(!ollamaInstalled)

- Generate E2E Tests Amazon Bedrock Provider (claude-opus-4-6 interleaved thinking) should omit requestMetadata from payload when not provided
- Generate E2E Tests Amazon Bedrock Provider (claude-opus-4-6 interleaved thinking) should pass requestMetadata to the SDK payload
- Generate E2E Tests Amazon Bedrock Provider (claude-opus-4-6 interleaved thinking) should use adaptive thinking without anthropic_beta
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should complete basic text generation
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should handle image input
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should handle multi-turn with thinking and tools
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should handle streaming
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should handle thinking
- Generate E2E Tests Amazon Bedrock Provider (claude-sonnet-4-5) should handle tool calling
- Generate E2E Tests Ant Ling Provider (Ling 3.1 Flash via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Ant Ling Provider (Ling 3.1 Flash via OpenAI Completions) should handle streaming
- Generate E2E Tests Ant Ling Provider (Ling 3.1 Flash via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Ant Ling Provider (Ling 3.1 Flash via OpenAI Completions) should handle tool calling
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should complete basic text generation
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle adaptive thinking with effort high
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle adaptive thinking with effort medium
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle image input
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle multi-turn with adaptive thinking and tools
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle streaming
- Generate E2E Tests Anthropic OAuth Provider (claude-opus-4-6 with adaptive thinking) should handle tool calling
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should complete basic text generation
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should handle image input
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should handle multi-turn with thinking and tools
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should handle streaming
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should handle thinking
- Generate E2E Tests Anthropic OAuth Provider (claude-sonnet-4-6) should handle tool calling
- Generate E2E Tests Anthropic Provider (claude-haiku-4-5) should complete basic text generation
- Generate E2E Tests Anthropic Provider (claude-haiku-4-5) should handle image input
- Generate E2E Tests Anthropic Provider (claude-haiku-4-5) should handle streaming
- Generate E2E Tests Anthropic Provider (claude-haiku-4-5) should handle tool calling
- Generate E2E Tests Azure OpenAI Responses Provider (gpt-4o-mini) should complete basic text generation
- Generate E2E Tests Azure OpenAI Responses Provider (gpt-4o-mini) should handle image input
- Generate E2E Tests Azure OpenAI Responses Provider (gpt-4o-mini) should handle streaming
- Generate E2E Tests Azure OpenAI Responses Provider (gpt-4o-mini) should handle tool calling
- Generate E2E Tests Baseten Provider (GLM 5.2 via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Baseten Provider (GLM 5.2 via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Baseten Provider (GLM 5.2 via OpenAI Completions) should handle streaming
- Generate E2E Tests Baseten Provider (GLM 5.2 via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Baseten Provider (GLM 5.2 via OpenAI Completions) should handle tool calling
- Generate E2E Tests Cerebras Provider (gpt-oss-120b via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Cerebras Provider (gpt-oss-120b via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Cerebras Provider (gpt-oss-120b via OpenAI Completions) should handle streaming
- Generate E2E Tests Cerebras Provider (gpt-oss-120b via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Cerebras Provider (gpt-oss-120b via OpenAI Completions) should handle tool calling
- Generate E2E Tests Cloudflare AI Gateway → Anthropic BYOK (claude-haiku-5-5 via /anthropic messages) should complete basic text generation
- Generate E2E Tests Cloudflare AI Gateway → Anthropic BYOK (claude-haiku-5-5 via /anthropic messages) should handle multi-turn with thinking and tools
- Generate E2E Tests Cloudflare AI Gateway → Anthropic BYOK (claude-haiku-5-5 via /anthropic messages) should handle streaming
- Generate E2E Tests Cloudflare AI Gateway → Anthropic BYOK (claude-haiku-5-5 via /anthropic messages) should handle thinking mode
- Generate E2E Tests Cloudflare AI Gateway → Anthropic BYOK (claude-haiku-5-5 via /anthropic messages) should handle tool calling
- Generate E2E Tests Cloudflare AI Gateway → OpenAI BYOK (gpt-5.1 via /openai responses) should complete basic text generation
- Generate E2E Tests Cloudflare AI Gateway → OpenAI BYOK (gpt-5.1 via /openai responses) should handle multi-turn with thinking and tools
- Generate E2E Tests Cloudflare AI Gateway → OpenAI BYOK (gpt-5.1 via /openai responses) should handle streaming
- Generate E2E Tests Cloudflare AI Gateway → OpenAI BYOK (gpt-5.1 via /openai responses) should handle thinking mode
- Generate E2E Tests Cloudflare AI Gateway → OpenAI BYOK (gpt-5.1 via /openai responses) should handle tool calling
- Generate E2E Tests Cloudflare AI Gateway → Workers AI (Kimi K2.6 via /compat) should complete basic text generation
- Generate E2E Tests Cloudflare AI Gateway → Workers AI (Kimi K2.6 via /compat) should handle multi-turn with thinking and tools
- Generate E2E Tests Cloudflare AI Gateway → Workers AI (Kimi K2.6 via /compat) should handle streaming
- Generate E2E Tests Cloudflare AI Gateway → Workers AI (Kimi K2.6 via /compat) should handle thinking mode
- Generate E2E Tests Cloudflare AI Gateway → Workers AI (Kimi K2.6 via /compat) should handle tool calling
- Generate E2E Tests Cloudflare Workers AI Provider (Kimi K2.6 via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Cloudflare Workers AI Provider (Kimi K2.6 via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Cloudflare Workers AI Provider (Kimi K2.6 via OpenAI Completions) should handle streaming
- Generate E2E Tests Cloudflare Workers AI Provider (Kimi K2.6 via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Cloudflare Workers AI Provider (Kimi K2.6 via OpenAI Completions) should handle tool calling
- Generate E2E Tests DeepSeek Provider (deepseek-flash via OpenAI Completions) should complete basic text generation
- Generate E2E Tests DeepSeek Provider (deepseek-flash via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests DeepSeek Provider (deepseek-flash via OpenAI Completions) should handle streaming
- Generate E2E Tests DeepSeek Provider (deepseek-flash via OpenAI Completions) should handle thinking mode
- Generate E2E Tests DeepSeek Provider (deepseek-flash via OpenAI Completions) should handle tool calling
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should complete basic text generation
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should handle image input
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should handle multi-turn with thinking and tools
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should handle streaming
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should handle thinking
- Generate E2E Tests Gemini Provider (gemini-2.5-flash) should handle tool calling
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should complete basic text generation
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should handle image input
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should handle multi-turn with thinking and tools
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should handle streaming
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should handle thinking
- Generate E2E Tests GitHub Copilot Provider (claude-sonnet-4 via Anthropic Messages) should handle tool calling
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should complete basic text generation
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should handle image input
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should handle multi-turn with thinking and tools
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should handle streaming
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should handle thinking
- Generate E2E Tests GitHub Copilot Provider (gpt-6-luna via OpenAI Responses) should handle tool calling
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should complete basic text generation
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should complete basic text generation with Vertex API key
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should handle image input
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should handle multi-turn with thinking and tools
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should handle streaming
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should handle thinking
- Generate E2E Tests Google Vertex Provider (gemini-3-flash-preview) should handle tool calling
- Generate E2E Tests Groq Provider (gpt-oss-20b via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Groq Provider (gpt-oss-20b via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Groq Provider (gpt-oss-20b via OpenAI Completions) should handle streaming
- Generate E2E Tests Groq Provider (gpt-oss-20b via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Groq Provider (gpt-oss-20b via OpenAI Completions) should handle tool calling
- Generate E2E Tests Hugging Face Provider (Kimi-K2.5 via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Hugging Face Provider (Kimi-K2.5 via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Hugging Face Provider (Kimi-K2.5 via OpenAI Completions) should handle streaming
- Generate E2E Tests Hugging Face Provider (Kimi-K2.5 via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Hugging Face Provider (Kimi-K2.5 via OpenAI Completions) should handle tool calling
- Generate E2E Tests Kimi For Coding Provider (kimi-for-coding via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Kimi For Coding Provider (kimi-for-coding via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Kimi For Coding Provider (kimi-for-coding via OpenAI Completions) should handle streaming
- Generate E2E Tests Kimi For Coding Provider (kimi-for-coding via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Kimi For Coding Provider (kimi-for-coding via OpenAI Completions) should handle tool calling
- Generate E2E Tests Meta Provider (muse-spark-1.3 via OpenAI Responses) should complete basic text generation
- Generate E2E Tests Meta Provider (muse-spark-1.3 via OpenAI Responses) should handle multi-turn with thinking and tools
- Generate E2E Tests Meta Provider (muse-spark-1.3 via OpenAI Responses) should handle streaming
- Generate E2E Tests Meta Provider (muse-spark-1.3 via OpenAI Responses) should handle thinking mode
- Generate E2E Tests Meta Provider (muse-spark-1.3 via OpenAI Responses) should handle tool calling
- Generate E2E Tests MiniMax Provider (MiniMax-M2.7 via Anthropic Messages) should complete basic text generation
- Generate E2E Tests MiniMax Provider (MiniMax-M2.7 via Anthropic Messages) should handle multi-turn with thinking and tools
- Generate E2E Tests MiniMax Provider (MiniMax-M2.7 via Anthropic Messages) should handle streaming
- Generate E2E Tests MiniMax Provider (MiniMax-M2.7 via Anthropic Messages) should handle thinking mode
- Generate E2E Tests MiniMax Provider (MiniMax-M2.7 via Anthropic Messages) should handle tool calling
- Generate E2E Tests Mistral Provider (ministral-14b-latest with image support) should complete basic text generation
- Generate E2E Tests Mistral Provider (ministral-14b-latest with image support) should handle image input
- Generate E2E Tests Mistral Provider (ministral-14b-latest with image support) should handle streaming
- Generate E2E Tests Mistral Provider (ministral-14b-latest with image support) should handle tool calling
- Generate E2E Tests Mistral Provider (mistral-medium-latest) should complete basic text generation
- Generate E2E Tests Mistral Provider (mistral-medium-latest) should handle multi-turn with thinking and tools
- Generate E2E Tests Mistral Provider (mistral-medium-latest) should handle streaming
- Generate E2E Tests Mistral Provider (mistral-medium-latest) should handle thinking mode
- Generate E2E Tests Mistral Provider (mistral-medium-latest) should handle tool calling
- Generate E2E Tests NVIDIA NIM Provider (Nemotron 3.5 Super VL) should complete basic text generation
- Generate E2E Tests NVIDIA NIM Provider (Nemotron 3.5 Super VL) should handle multi-turn with thinking and tools
- Generate E2E Tests NVIDIA NIM Provider (Nemotron 3.5 Super VL) should handle streaming
- Generate E2E Tests NVIDIA NIM Provider (Nemotron 3.5 Super VL) should handle thinking mode
- Generate E2E Tests NVIDIA NIM Provider (Nemotron 3.5 Super VL) should handle tool calling
- Generate E2E Tests Ollama Provider (gpt-oss-20b via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Ollama Provider (gpt-oss-20b via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Ollama Provider (gpt-oss-20b via OpenAI Completions) should handle streaming
- Generate E2E Tests Ollama Provider (gpt-oss-20b via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Ollama Provider (gpt-oss-20b via OpenAI Completions) should handle tool calling
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should complete basic text generation
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should handle image input
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should handle multi-turn with thinking and tools
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should handle streaming
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should handle thinking with reasoningEffort xhigh
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol via WebSocket) should handle tool calling
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should complete basic text generation
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should handle image input
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should handle multi-turn with thinking and tools
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should handle streaming
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should handle thinking with reasoningEffort xhigh
- Generate E2E Tests OpenAI Codex Provider (gpt-6.1-sol) should handle tool calling
- Generate E2E Tests OpenAI Completions Provider (gpt-4o-mini) should complete basic text generation
- Generate E2E Tests OpenAI Completions Provider (gpt-4o-mini) should handle image input
- Generate E2E Tests OpenAI Completions Provider (gpt-4o-mini) should handle streaming
- Generate E2E Tests OpenAI Completions Provider (gpt-4o-mini) should handle tool calling
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should complete basic text generation
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should handle image input
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should handle multi-turn with thinking and tools
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should handle streaming
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should handle thinking
- Generate E2E Tests OpenAI Responses Provider (gpt-5.4) should handle tool calling
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should complete basic text generation
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should handle image input
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should handle streaming
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should handle thinking mode
- Generate E2E Tests OpenRouter Provider (glm-4.6v via OpenAI Completions) should handle tool calling
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, CN region) should complete basic text generation
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, CN region) should handle multi-turn with thinking and tools
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, CN region) should handle streaming
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, CN region) should handle thinking mode
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, CN region) should handle tool calling
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, international) should complete basic text generation
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, international) should handle multi-turn with thinking and tools
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, international) should handle streaming
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, international) should handle thinking mode
- Generate E2E Tests Qwen Token Plan Individual Provider (Qwen3.8-Max, international) should handle tool calling
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, CN region) should complete basic text generation
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, CN region) should handle multi-turn with thinking and tools
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, CN region) should handle streaming
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, CN region) should handle thinking mode
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, CN region) should handle tool calling
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, international) should complete basic text generation
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, international) should handle multi-turn with thinking and tools
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, international) should handle streaming
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, international) should handle thinking mode
- Generate E2E Tests Qwen Token Plan Provider (Qwen3.7-Max, international) should handle tool calling
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should complete basic text generation
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should handle image input
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should handle streaming
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should handle thinking mode
- Generate E2E Tests Together AI Provider (Kimi-K3 via OpenAI Completions) should handle tool calling
- Generate E2E Tests Vercel AI Gateway Provider (anthropic/claude-opus-4.5 via Anthropic Messages) should complete basic text generation
- Generate E2E Tests Vercel AI Gateway Provider (anthropic/claude-opus-4.5 via Anthropic Messages) should handle image input
- Generate E2E Tests Vercel AI Gateway Provider (anthropic/claude-opus-4.5 via Anthropic Messages) should handle multi-turn with tools
- Generate E2E Tests Vercel AI Gateway Provider (anthropic/claude-opus-4.5 via Anthropic Messages) should handle streaming
- Generate E2E Tests Vercel AI Gateway Provider (anthropic/claude-opus-4.5 via Anthropic Messages) should handle tool calling
- Generate E2E Tests Vercel AI Gateway Provider (google/gemini-2.5-flash via Anthropic Messages) should complete basic text generation
- Generate E2E Tests Vercel AI Gateway Provider (google/gemini-2.5-flash via Anthropic Messages) should handle image input
- Generate E2E Tests Vercel AI Gateway Provider (google/gemini-2.5-flash via Anthropic Messages) should handle multi-turn with tools
- Generate E2E Tests Vercel AI Gateway Provider (google/gemini-2.5-flash via Anthropic Messages) should handle streaming
- Generate E2E Tests Vercel AI Gateway Provider (google/gemini-2.5-flash via Anthropic Messages) should handle tool calling
- Generate E2E Tests Vercel AI Gateway Provider (openai/gpt-5.1-codex-max via Anthropic Messages) should complete basic text generation
- Generate E2E Tests Vercel AI Gateway Provider (openai/gpt-5.1-codex-max via Anthropic Messages) should handle image input
- Generate E2E Tests Vercel AI Gateway Provider (openai/gpt-5.1-codex-max via Anthropic Messages) should handle multi-turn with tools
- Generate E2E Tests Vercel AI Gateway Provider (openai/gpt-5.1-codex-max via Anthropic Messages) should handle streaming
- Generate E2E Tests Vercel AI Gateway Provider (openai/gpt-5.1-codex-max via Anthropic Messages) should handle tool calling
- Generate E2E Tests Xiaomi MiMo (API billing) Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages) should complete basic text generation
- Generate E2E Tests Xiaomi MiMo (API billing) Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages) should handle multi-turn with thinking and tools
- Generate E2E Tests Xiaomi MiMo (API billing) Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages) should handle streaming
- Generate E2E Tests Xiaomi MiMo (API billing) Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages) should handle thinking mode
- Generate E2E Tests Xiaomi MiMo (API billing) Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages) should handle tool calling
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, AMS region) should complete basic text generation
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, AMS region) should handle multi-turn with thinking and tools
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, AMS region) should handle streaming
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, AMS region) should handle thinking mode
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, AMS region) should handle tool calling
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, CN region) should complete basic text generation
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, CN region) should handle multi-turn with thinking and tools
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, CN region) should handle streaming
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, CN region) should handle thinking mode
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, CN region) should handle tool calling
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, SGP region) should complete basic text generation
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, SGP region) should handle multi-turn with thinking and tools
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, SGP region) should handle streaming
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, SGP region) should handle thinking mode
- Generate E2E Tests Xiaomi MiMo Token Plan Provider (Xiaomi MiMo-V2.5-Pro via Anthropic Messages, SGP region) should handle tool calling
- Generate E2E Tests xAI Provider (grok-4.7 via OpenAI Responses) should complete basic text generation
- Generate E2E Tests xAI Provider (grok-4.7 via OpenAI Responses) should handle multi-turn with thinking and tools
- Generate E2E Tests xAI Provider (grok-4.7 via OpenAI Responses) should handle streaming
- Generate E2E Tests xAI Provider (grok-4.7 via OpenAI Responses) should handle thinking mode
- Generate E2E Tests xAI Provider (grok-4.7 via OpenAI Responses) should handle tool calling
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should complete basic text generation
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should handle image input
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should handle multi-turn with thinking and tools
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should handle streaming
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should handle thinking mode
- Generate E2E Tests zAI Provider (glm-5.4 via OpenAI Completions) should handle tool calling

### `packages/ai/test/tokens.test.ts` (32)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.META_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken) ; skipIf(!hasBedrockCredentials()) ; skip (unconditional in the file)

- Token Statistics on Abort Amazon Bedrock Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Anthropic OAuth Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Anthropic Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Azure OpenAI Responses Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Baseten Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Cerebras Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Cloudflare AI Gateway Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Cloudflare Workers AI Provider should include token stats when aborted mid-stream
- Token Statistics on Abort GitHub Copilot Provider claude-haiku-4.5 - should include token stats when aborted mid-stream
- Token Statistics on Abort GitHub Copilot Provider claude-sonnet-4 - should include token stats when aborted mid-stream
- Token Statistics on Abort Google Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Groq Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Hugging Face Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Kimi For Coding Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Meta Provider should include token stats when aborted mid-stream
- Token Statistics on Abort MiniMax Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Mistral Provider should include token stats when aborted mid-stream
- Token Statistics on Abort OpenAI Codex Provider gpt-6.1-sol - should include token stats when aborted mid-stream
- Token Statistics on Abort OpenAI Completions Provider should include token stats when aborted mid-stream
- Token Statistics on Abort OpenAI Responses Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Qwen Token Plan (CN) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Qwen Token Plan Individual (CN) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Qwen Token Plan Individual Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Qwen Token Plan Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Together AI Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Vercel AI Gateway Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Xiaomi MiMo (API billing) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Xiaomi MiMo Token Plan (AMS) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Xiaomi MiMo Token Plan (CN) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort Xiaomi MiMo Token Plan (SGP) Provider should include token stats when aborted mid-stream
- Token Statistics on Abort xAI Provider should include token stats when aborted mid-stream
- Token Statistics on Abort zAI Provider should include token stats when aborted mid-stream

### `packages/ai/test/tool-call-id-normalization.test.ts` (4)

이유: skipIf(!copilotToken || !openrouterKey) ; skipIf(!copilotToken || !codexToken) ; skipIf(!openrouterKey) ; skipIf(!codexToken)

- Tool Call ID Normalization - Live Handoff github-copilot -> openai-codex should normalize pipe-separated IDs
- Tool Call ID Normalization - Live Handoff github-copilot -> openrouter should normalize pipe-separated IDs
- Tool Call ID Normalization - Prefilled Context openai-codex should handle prefilled context with long pipe-separated IDs
- Tool Call ID Normalization - Prefilled Context openrouter should handle prefilled context with long pipe-separated IDs

### `packages/ai/test/tool-call-without-result.test.ts` (31)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!hasBedrockCredentials()) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!openaiCodexToken)

- Tool Call Without Result Tests Amazon Bedrock Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Anthropic OAuth Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Anthropic Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Azure OpenAI Responses Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Baseten Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Cerebras Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Cloudflare AI Gateway Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Cloudflare Workers AI Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests GitHub Copilot Provider claude-haiku-4.5 - should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests GitHub Copilot Provider claude-sonnet-4 - should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Google Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Groq Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Hugging Face Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Kimi For Coding Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests MiniMax Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Mistral Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests OpenAI Codex Provider gpt-6.1-sol - should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests OpenAI Completions Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests OpenAI Responses Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Qwen Token Plan (CN) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Qwen Token Plan Individual (CN) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Qwen Token Plan Individual Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Qwen Token Plan Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Together AI Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Vercel AI Gateway Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Xiaomi MiMo (API billing) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Xiaomi MiMo Token Plan (AMS) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Xiaomi MiMo Token Plan (CN) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests Xiaomi MiMo Token Plan (SGP) Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests xAI Provider should filter out tool calls without corresponding tool results
- Tool Call Without Result Tests zAI Provider should filter out tool calls without corresponding tool results

### `packages/ai/test/total-tokens.test.ts` (35)

이유: skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!anthropicOAuthToken) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!process.env.OPENROUTER_API_KEY) ; skipIf(!githubCopilotToken) ; skipIf(!hasBedrockCredentials()) ; skipIf(!openaiCodexToken)

- totalTokens field Amazon Bedrock claude-sonnet-4-5 - should return totalTokens equal to sum of components
- totalTokens field Anthropic (API Key) claude-sonnet-4-6 - should return totalTokens equal to sum of components
- totalTokens field Anthropic (OAuth) claude-sonnet-4 - should return totalTokens equal to sum of components
- totalTokens field Azure OpenAI Responses gpt-4o-mini - should return totalTokens equal to sum of components
- totalTokens field Baseten GLM 5.2 - should return totalTokens equal to sum of components
- totalTokens field Cerebras gpt-oss-120b - should return totalTokens equal to sum of components
- totalTokens field Cloudflare AI Gateway workers-ai/@cf/zai-org/glm-5.3 - should return totalTokens equal to sum of components
- totalTokens field Cloudflare Workers AI @cf/zai-org/glm-5.3 - should return totalTokens equal to sum of components
- totalTokens field GitHub Copilot (OAuth) claude-haiku-4.5 - should return totalTokens equal to sum of components
- totalTokens field GitHub Copilot (OAuth) claude-sonnet-4 - should return totalTokens equal to sum of components
- totalTokens field Google gemini-2.5-flash - should return totalTokens equal to sum of components
- totalTokens field Groq openai/gpt-oss-120b - should return totalTokens equal to sum of components
- totalTokens field Hugging Face Kimi-K2.5 - should return totalTokens equal to sum of components
- totalTokens field Kimi For Coding kimi-for-coding - should return totalTokens equal to sum of components
- totalTokens field MiniMax MiniMax-M2.7 - should return totalTokens equal to sum of components
- totalTokens field Mistral mistral-medium-latest - should return totalTokens equal to sum of components
- totalTokens field OpenAI Codex (OAuth) gpt-6.1-sol - should return totalTokens equal to sum of components
- totalTokens field OpenAI Completions gpt-4o-mini - should return totalTokens equal to sum of components
- totalTokens field OpenAI Responses claude-haiku-4.5 - should return totalTokens equal to sum of components
- totalTokens field OpenRouter anthropic/claude-sonnet-4.5 - should return totalTokens equal to sum of components
- totalTokens field OpenRouter deepseek/deepseek-chat - should return totalTokens equal to sum of components (2번)
- totalTokens field OpenRouter google/gemini-3.8-flash - should return totalTokens equal to sum of components
- totalTokens field OpenRouter mistralai/mistral-small-3.2-24b-instruct - should return totalTokens equal to sum of components
- totalTokens field Qwen Token Plan (CN) qwen3.7-max - should return totalTokens equal to sum of components
- totalTokens field Qwen Token Plan Individual (CN) qwen3.8-max - should return totalTokens equal to sum of components
- totalTokens field Qwen Token Plan Individual qwen3.8-max - should return totalTokens equal to sum of components
- totalTokens field Qwen Token Plan qwen3.7-max - should return totalTokens equal to sum of components
- totalTokens field Together AI Kimi-K2.6 - should return totalTokens equal to sum of components
- totalTokens field Vercel AI Gateway google/gemini-2.5-flash - should return totalTokens equal to sum of components
- totalTokens field Xiaomi MiMo (API billing) mimo-v2.6-pro - should return totalTokens equal to sum of components
- totalTokens field Xiaomi MiMo Token Plan (AMS) mimo-v2.6-pro - should return totalTokens equal to sum of components
- totalTokens field Xiaomi MiMo Token Plan (CN) mimo-v2.6-pro - should return totalTokens equal to sum of components
- totalTokens field Xiaomi MiMo Token Plan (SGP) mimo-v2.6-pro - should return totalTokens equal to sum of components
- totalTokens field xAI grok-4.3 - should return totalTokens equal to sum of components
- totalTokens field z.ai glm-5.4 - should return totalTokens equal to sum of components

### `packages/ai/test/unicode-surrogate.test.ts` (93)

이유: skipIf(!process.env.GEMINI_API_KEY) ; skipIf(!process.env.OPENAI_API_KEY) ; skipIf(!hasAzureOpenAICredentials()) ; skipIf(!process.env.ANTHROPIC_API_KEY) ; skipIf(!anthropicOAuthToken) ; skipIf(!githubCopilotToken) ; skipIf(!process.env.XAI_API_KEY) ; skipIf(!process.env.GROQ_API_KEY) ; skipIf(!process.env.CEREBRAS_API_KEY) ; skipIf(!hasCloudflareWorkersAICredentials()) ; skipIf(!hasCloudflareAiGatewayCredentials()) ; skipIf(!process.env.HF_TOKEN) ; skipIf(!process.env.TOGETHER_API_KEY) ; skipIf(!process.env.BASETEN_API_KEY) ; skipIf(!process.env.ZAI_API_KEY) ; skipIf(!process.env.MISTRAL_API_KEY) ; skipIf(!process.env.MINIMAX_API_KEY) ; skipIf(!process.env.XIAOMI_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_AMS_API_KEY) ; skipIf(!process.env.XIAOMI_TOKEN_PLAN_SGP_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_API_KEY) ; skipIf(!process.env.QWEN_TOKEN_PLAN_CN_API_KEY) ; skipIf(!process.env.KIMI_API_KEY) ; skipIf(!process.env.AI_GATEWAY_API_KEY) ; skipIf(!hasBedrockCredentials()) ; skipIf(!openaiCodexToken)

- AI Providers Unicode Surrogate Pair Tests Amazon Bedrock Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Amazon Bedrock Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Amazon Bedrock Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Anthropic OAuth Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Anthropic OAuth Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Anthropic OAuth Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Anthropic Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Anthropic Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Anthropic Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Azure OpenAI Responses Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Azure OpenAI Responses Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Azure OpenAI Responses Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Baseten Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Baseten Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Baseten Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Cerebras Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Cerebras Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Cerebras Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Cloudflare AI Gateway Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Cloudflare AI Gateway Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Cloudflare AI Gateway Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Cloudflare Workers AI Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Cloudflare Workers AI Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Cloudflare Workers AI Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-haiku-4.5 - should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-haiku-4.5 - should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-haiku-4.5 - should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-sonnet-4 - should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-sonnet-4 - should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests GitHub Copilot Provider Unicode Handling claude-sonnet-4 - should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Google Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Google Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Google Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Groq Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Groq Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Groq Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Hugging Face Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Hugging Face Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Hugging Face Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Kimi For Coding Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Kimi For Coding Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Kimi For Coding Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests MiniMax Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests MiniMax Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests MiniMax Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Mistral Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Mistral Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Mistral Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Codex Provider Unicode Handling gpt-6.1-sol - should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Codex Provider Unicode Handling gpt-6.1-sol - should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests OpenAI Codex Provider Unicode Handling gpt-6.1-sol - should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Completions Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Completions Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests OpenAI Completions Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Responses Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests OpenAI Responses Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests OpenAI Responses Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan (CN) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan (CN) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan (CN) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual (CN) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual (CN) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual (CN) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Individual Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Qwen Token Plan Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Together AI Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Together AI Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Together AI Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Vercel AI Gateway Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Vercel AI Gateway Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Vercel AI Gateway Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo (API billing) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo (API billing) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo (API billing) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (AMS) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (AMS) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (AMS) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (CN) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (CN) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (CN) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (SGP) Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (SGP) Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests Xiaomi MiMo Token Plan (SGP) Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests xAI Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests xAI Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests xAI Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results
- AI Providers Unicode Surrogate Pair Tests zAI Provider Unicode Handling should handle emoji in tool results
- AI Providers Unicode Surrogate Pair Tests zAI Provider Unicode Handling should handle real-world LinkedIn comment data with emoji
- AI Providers Unicode Surrogate Pair Tests zAI Provider Unicode Handling should handle unpaired high surrogate (0xD83D) in tool results

### `packages/ai/test/xhigh.test.ts` (3)

이유: skipIf(!process.env.OPENAI_API_KEY)

- xhigh reasoning gpt 5.5 (supports xhigh) should work with openai-responses
- xhigh reasoning gpt-5.1 (does not support xhigh) should error with openai-completions when using xhigh
- xhigh reasoning gpt-5.1 (does not support xhigh) should error with openai-responses when using xhigh

### `packages/ai/test/xiaomi-token-plan-ams-anthropic-empty-signature-smoke.test.ts` (1)

이유: skipIf(!apiKey)

- Xiaomi Token Plan AMS Anthropic empty thinking signature smoke reproduces empty thinking signatures and preserves them for replay

### `packages/ai/test/zen.test.ts` (129)

이유: skipIf(!process.env.OPENCODE_API_KEY)

- OpenCode Models Smoke Test OpenCode Go: beam-contributor
- OpenCode Models Smoke Test OpenCode Go: claude-haiku-5-5
- OpenCode Models Smoke Test OpenCode Go: deepseek-v4-pro
- OpenCode Models Smoke Test OpenCode Go: deepseek-v4.1-flash
- OpenCode Models Smoke Test OpenCode Go: deepseek-v4.1-flash-fast
- OpenCode Models Smoke Test OpenCode Go: gemini-4-argon
- OpenCode Models Smoke Test OpenCode Go: glm-5.3
- OpenCode Models Smoke Test OpenCode Go: glm-5.3-fast
- OpenCode Models Smoke Test OpenCode Go: glm-5.3-flash
- OpenCode Models Smoke Test OpenCode Go: glm-5.4
- OpenCode Models Smoke Test OpenCode Go: gpt-5.6-luna
- OpenCode Models Smoke Test OpenCode Go: gpt-6-luna
- OpenCode Models Smoke Test OpenCode Go: grok-4.7
- OpenCode Models Smoke Test OpenCode Go: hy4
- OpenCode Models Smoke Test OpenCode Go: hy4-flash
- OpenCode Models Smoke Test OpenCode Go: iceman-contributor-free
- OpenCode Models Smoke Test OpenCode Go: kimi-k3
- OpenCode Models Smoke Test OpenCode Go: kimi-k3.1-pro
- OpenCode Models Smoke Test OpenCode Go: kimi-k3.1-pro-fast
- OpenCode Models Smoke Test OpenCode Go: kimi-k3.2-flash
- OpenCode Models Smoke Test OpenCode Go: longcat-2.5
- OpenCode Models Smoke Test OpenCode Go: mimo-v2.6-flash
- OpenCode Models Smoke Test OpenCode Go: mimo-v2.6-pro
- OpenCode Models Smoke Test OpenCode Go: minimax-m3
- OpenCode Models Smoke Test OpenCode Go: minimax-m3.1-flash
- OpenCode Models Smoke Test OpenCode Go: minimax-m4
- OpenCode Models Smoke Test OpenCode Go: muse-ember-1.1
- OpenCode Models Smoke Test OpenCode Go: qwen3.7-plus
- OpenCode Models Smoke Test OpenCode Go: qwen3.8-flash
- OpenCode Models Smoke Test OpenCode Go: qwen3.8-max
- OpenCode Models Smoke Test OpenCode Go: qwen4-max
- OpenCode Models Smoke Test OpenCode Go: step-5
- OpenCode Models Smoke Test OpenCode Go: subq-savant-1.4
- OpenCode Models Smoke Test OpenCode Go: subq-savant-1.5
- OpenCode Models Smoke Test OpenCode Zen: amazon-ergo-1.0
- OpenCode Models Smoke Test OpenCode Zen: big-pickle
- OpenCode Models Smoke Test OpenCode Zen: claude-fable-5
- OpenCode Models Smoke Test OpenCode Zen: claude-fable-5-1
- OpenCode Models Smoke Test OpenCode Zen: claude-fable-5-2
- OpenCode Models Smoke Test OpenCode Zen: claude-haiku-4-5
- OpenCode Models Smoke Test OpenCode Zen: claude-haiku-5-5
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-4-5
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-4-6
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-4-7
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-4-8
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-5
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-5-5
- OpenCode Models Smoke Test OpenCode Zen: claude-opus-5-6
- OpenCode Models Smoke Test OpenCode Zen: claude-sonnet-4-6
- OpenCode Models Smoke Test OpenCode Zen: claude-sonnet-5
- OpenCode Models Smoke Test OpenCode Zen: claude-sonnet-5-5
- OpenCode Models Smoke Test OpenCode Zen: claude-sonnet-5-6
- OpenCode Models Smoke Test OpenCode Zen: deepseek-v4-pro
- OpenCode Models Smoke Test OpenCode Zen: deepseek-v4.1-flash
- OpenCode Models Smoke Test OpenCode Zen: deepseek-v4.1-flash-fast
- OpenCode Models Smoke Test OpenCode Zen: deepseek-v4.1-flash-free
- OpenCode Models Smoke Test OpenCode Zen: deepseek-v4.1-flash-ultra-fast
- OpenCode Models Smoke Test OpenCode Zen: flint-v1.1-free
- OpenCode Models Smoke Test OpenCode Zen: gemini-3.5-flash
- OpenCode Models Smoke Test OpenCode Zen: gemini-3.5-flash-lite
- OpenCode Models Smoke Test OpenCode Zen: gemini-3.6-flash
- OpenCode Models Smoke Test OpenCode Zen: gemini-3.7-flash
- OpenCode Models Smoke Test OpenCode Zen: gemini-3.8-flash
- OpenCode Models Smoke Test OpenCode Zen: gemini-4-argon
- OpenCode Models Smoke Test OpenCode Zen: gemini-4-carbon
- OpenCode Models Smoke Test OpenCode Zen: gemini-4-hydrogen
- OpenCode Models Smoke Test OpenCode Zen: gemini-4-neon
- OpenCode Models Smoke Test OpenCode Zen: gemini-helium
- OpenCode Models Smoke Test OpenCode Zen: glm-5.3
- OpenCode Models Smoke Test OpenCode Zen: glm-5.3-fast
- OpenCode Models Smoke Test OpenCode Zen: glm-5.3-flash
- OpenCode Models Smoke Test OpenCode Zen: gpt-5
- OpenCode Models Smoke Test OpenCode Zen: gpt-5-codex
- OpenCode Models Smoke Test OpenCode Zen: gpt-5-nano
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.1
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.1-codex
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.1-codex-max
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.1-codex-mini
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.2
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.2-codex
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.3-codex
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.4
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.4-mini
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.4-nano
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.4-pro
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.5
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.5-pro
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.6-luna
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.6-sol
- OpenCode Models Smoke Test OpenCode Zen: gpt-5.6-terra
- OpenCode Models Smoke Test OpenCode Zen: gpt-6-astra
- OpenCode Models Smoke Test OpenCode Zen: gpt-6-luna
- OpenCode Models Smoke Test OpenCode Zen: gpt-6-sol
- OpenCode Models Smoke Test OpenCode Zen: gpt-6.1-sol
- OpenCode Models Smoke Test OpenCode Zen: gpt-6.2-astra
- OpenCode Models Smoke Test OpenCode Zen: gpt-6.2-sol
- OpenCode Models Smoke Test OpenCode Zen: gpt-6.3-astra
- OpenCode Models Smoke Test OpenCode Zen: grok-4.5
- OpenCode Models Smoke Test OpenCode Zen: grok-4.6
- OpenCode Models Smoke Test OpenCode Zen: grok-4.7
- OpenCode Models Smoke Test OpenCode Zen: grok-build-0.1
- OpenCode Models Smoke Test OpenCode Zen: hy4
- OpenCode Models Smoke Test OpenCode Zen: hy4-flash-free
- OpenCode Models Smoke Test OpenCode Zen: iceman-free
- OpenCode Models Smoke Test OpenCode Zen: kimi-k3
- OpenCode Models Smoke Test OpenCode Zen: kimi-k3.1-pro
- OpenCode Models Smoke Test OpenCode Zen: kimi-k3.1-pro-fast
- OpenCode Models Smoke Test OpenCode Zen: mimo-v2.6-flash-free
- OpenCode Models Smoke Test OpenCode Zen: minimax-m2.5
- OpenCode Models Smoke Test OpenCode Zen: minimax-m2.7
- OpenCode Models Smoke Test OpenCode Zen: minimax-m3
- OpenCode Models Smoke Test OpenCode Zen: minimax-m3.1-flash
- OpenCode Models Smoke Test OpenCode Zen: mistral-large-4
- OpenCode Models Smoke Test OpenCode Zen: muse-ember-1.0
- OpenCode Models Smoke Test OpenCode Zen: muse-ember-1.1
- OpenCode Models Smoke Test OpenCode Zen: muse-ember-1.1-free
- OpenCode Models Smoke Test OpenCode Zen: muse-spark-1.2
- OpenCode Models Smoke Test OpenCode Zen: muse-spark-1.3
- OpenCode Models Smoke Test OpenCode Zen: muse-wonder-1.0
- OpenCode Models Smoke Test OpenCode Zen: nemotron-3.5-lightning-free
- OpenCode Models Smoke Test OpenCode Zen: nemotron-3.5-super-vl
- OpenCode Models Smoke Test OpenCode Zen: nemotron-3.5-super-vl-free
- OpenCode Models Smoke Test OpenCode Zen: qwen3.5-plus
- OpenCode Models Smoke Test OpenCode Zen: qwen3.6-plus
- OpenCode Models Smoke Test OpenCode Zen: qwen3.8-flash
- OpenCode Models Smoke Test OpenCode Zen: qwen3.8-max
- OpenCode Models Smoke Test OpenCode Zen: qwen3.8-omni-flash
- OpenCode Models Smoke Test OpenCode Zen: subq-savant-1.4
- OpenCode Models Smoke Test OpenCode Zen: subq-savant-1.5

### `packages/chord/test/node/esbuild.test.ts` (3)

이유: skipIf(process.platform !== "linux")

- esbuild's idle stop keeps the service while one build is held and a sibling fails past the idle time; stops after a failed one (Astra)
- esbuild's idle stop restarts the idle time with every build: one running past an earlier build's idle time completes
- esbuild's idle stop stops the service once no build ran for 2 s, and the next build starts it again

### `packages/chord/test/node/files/file-watcher.test.ts` (1)

이유: runIf(process.platform === "darwin") ; skipIf(process.platform === "win32" || process.platform === "darwin")

- one scan for a start: watches before listings, rescans of parts, skipped directories watches each directory of a tree before its first scan lists it, so that scan is the only one: a write right after a listing is its watch's event

### `packages/chord/test/node/http/file.test.ts` (1)

이유: skipIf(process.platform !== "linux")

- fileResponse closes its handle on every path; opens none when nothing is written

### `packages/chord/test/node/plugins/base-records.test.ts` (1)

이유: skipIf(process.platform === "win32") ; runIf(process.platform === "win32")

- a recorded file keeps a recorded file's directory's ancestor from being renamed while it is watched (Windows)

### `packages/chord/test/node/plugins/install.test.ts` (1)

이유: skipIf(NPM_REFUSES_GIT) ; skipIf(process.platform !== "linux") ; skipIf(process.platform === "win32")

- fetchPlugin closes the packed file when it stops past the bound, an archive larger than the read-ahead too

### `packages/chord/test/node/react/hooks.test.ts` (6)

이유: skipIf(CHROMIUM === undefined)

- React bindings calls the latest listener of useEvents, follows its member and stops at unmount
- React bindings hold while mounted, re-render on change, release on unmount
- React bindings keeps page state across a remount by a new function, a new key starting fresh
- React bindings re-renders messages in a language chosen live, keeping half-typed inputs
- React bindings reads a reference while it is live, following a change of its grant while mounted (useLive)
- React bindings useRegistry: a usable value in the first render, else once usable; a reload; another registry or host (ERNDL-1744)

### `packages/chord/test/node/reload/base.test.ts` (2)

이유: skipIf(CHROMIUM === undefined)

- a change of base code names a change of the web entry as base code (`plugins.state.base`); an apply names it, restart needed
- a change of base code reloads the page, ends calls in flight with the link, loses page state and keeps server state

### `packages/chord/test/node/reload/contracts.test.ts` (5)

이유: skipIf(CHROMIUM === undefined)

- a reload changing a contract fails a call at once with the cause while the type is removed
- a reload changing a contract fails a call at once with the cause while the version is refused
- a reload changing a contract keeps an old page working through the mapping of a contract the new code accepts
- a reload changing a contract keeps the last values while the type is removed and binds again when the type returns
- a reload changing a contract keeps the last values while the version is refused and binds once the page's code updates

### `packages/chord/test/node/reload/failed.test.ts` (6)

이유: skipIf(CHROMIUM === undefined)

- a reload whose new code fails keeps a web plugin whose new build fails on its old code, its component and state on screen
- a reload whose new code fails keeps a web plugin whose new script throws in the page on its old code, reported in the page; the server marks it applied (open: pages don't report kept-old plugins back)
- a reload whose new code fails keeps a worker plugin whose new build fails on its old code, the page untouched
- a reload whose new code fails keeps a worker plugin whose new evaluation fails on its old code, the page untouched
- a reload whose new code fails keeps a worker plugin whose new setup fails on its old code, the page untouched
- a reload whose new code fails shows a failure with the last values when new code passes staging and fails at activation, until a fix

### `packages/chord/test/node/reload/jobs.test.ts` (2)

이유: skipIf(CHROMIUM === undefined)

- a job running across a reload across a restart of code holding natives
- a job running across a reload across a restart of pure code

### `packages/chord/test/node/reload/pure.test.ts` (3)

이유: skipIf(CHROMIUM === undefined)

- a reload of pure code on the server stays live while a running call finishes on the old code, then shows the new code's snapshot
- a reload of pure code on the worker stays live while a running call finishes on the old code, then shows the new code's snapshot
- a reload of pure code shows loading once, then the new code, for a pure server object over a worker object when only it reloads

### `packages/chord/test/node/reload/restart.test.ts` (4)

이유: skipIf(CHROMIUM === undefined)

- a reload restarting an object with natives cuts a running call off at the reload drain bound on the server, then runs the waiting call on the new code
- a reload restarting an object with natives cuts a running call off at the reload drain bound on the worker, then runs the waiting call on the new code
- a reload restarting an object with natives on the server stays live while the old code drains, then shows loading and a fresh snapshot from the new code
- a reload restarting an object with natives on the worker stays live while the old code drains, then shows loading and a fresh snapshot from the new code

### `packages/chord/test/node/reload/rollout.test.ts` (5)

이유: skipIf(CHROMIUM === undefined)

- a rollout across hosts binds a page that connects while a restart drains to the new code once it is live
- a rollout across hosts brings a page whose link was down during the rollout onto the new scripts and the new code
- a rollout across hosts ends two rollouts back to back on the second's code, the page following without failing
- a rollout across hosts keeps the view of a server consumer bound while its worker provider moves to a new version with it
- a rollout across hosts reloads the server, then the running workers, then the clients; a worker not running starts on the new code

### `packages/chord/test/node/reload/web.test.ts` (3)

이유: skipIf(CHROMIUM === undefined)

- a reload of a web plugin ends a call the reloaded plugin's old component made `released`, nothing committed (open: useHold's release on a reload's unmount aborts it)
- a reload of a web plugin remounts only the reloaded plugin's components, keeping page state, the other plugins and the scroll
- a reload of a web plugin removes and restores a view whose plugin's contributions change, the other plugins untouched

### `packages/chord/test/node/surfaces/base-process.test.ts` (2)

이유: skipIf(process.platform !== "linux")

- a child without an answer rejects when the child ends without answering
- the context aborted while the child reads: rejects with the abort, the child killed (ERNDL-1243 round 2, must 3)

### `packages/chord/test/node/surfaces/node-base.test.ts` (1)

이유: skipIf(process.platform !== "linux")

- the scan's child ends at its context's abort and kills its child (Astra, round 2, must 3)

### `packages/chord/test/node/surfaces/surface-build.test.ts` (3)

이유: skipIf(process.platform !== "linux")

- a rollout step during the first build stops waiting at its context's abort, before the build ends; the build goes on for everyone else
- rollouts during the first build each step publishes the set its rollout applied, read before it waits for the build
- the close kills the build's child under way; the build fails (ERNDL-1243 round 2, must 3)

### `packages/chord/test/node/tui/launcher.test.ts` (8)

이유: skipIf(TUI_NODE === undefined)

- a terminal client answers eight requests at once, refuses more, and ignores SIGUSR1 (Opus E10, E8; ERNDL-1319)
- a terminal client draws its prompt in its own colours and ignores keys typed before it appeared (Opus E4)
- a terminal client ends on Ctrl-C while its prompt is open, whatever the sandbox asks (Opus E11)
- a terminal client ends on three Ctrl-C within a second, though the sandbox ignores them (Opus R2)
- a terminal client holds the sandbox's frames while its prompt is open, and refuses a second request meanwhile (Fable H1, Opus M1)
- a terminal client pairs with the server: the code shown, approved by the owner, then the client runs
- a terminal client runs the app's terminal code with the plugins, confirms its actions, applies an edit in place, exits
- a terminal client survives what the sandbox sends to break it, and gives the terminal back when the sandbox dies (Opus E3)

### `packages/chord/test/node/tui/sandbox.test.ts` (4)

이유: skipIf(TUI_NODE === undefined)

- the sandbox as a process reaches no terminal, file, SQLite, network or environment, past any JavaScript (Opus E1, E2)
- the sandbox closes every escape to the app's code and to plugins, on a real terminal (Fable C1, Opus H1, E1, E2)
- the sandbox gives raw downloaded code no builtin and no import(), whatever it puts on Object.prototype
- the sandbox starts with a symlinked temporary directory without expanding file permissions

### `packages/chord/test/node/web/language.test.ts` (2)

이유: skipIf(CHROMIUM === undefined)

- the page's language applies the user's pick made before the page starts at once
- the page's language writes lang and dir on the root element, from the device, then the user's pick

### `packages/chord/test/node/web/page.test.ts` (6)

이유: skipIf(CHROMIUM === undefined)

- a page applies the user's theme pick made before the page starts at once
- a page loads a lazy chunk once at its first call, sharing the page's React, under the page's CSP
- a page loads the plugins, applies an edit in place keeping the page's state, and follows the theme
- a page records a click as the root of one trace through the server into the worker, stored by the server
- a page reloads when the server comes back with another base bundle
- a page writes no theme on :root with themes: false, so the app's own variables stand

### `packages/chord/test/node/web/styles-timeouts.test.ts` (2)

이유: skipIf(CHROMIUM === undefined)

- a page's plugin stylesheets applies a stylesheet that loads after its 10 s, without another update
- a page's plugin stylesheets ends the wait for a stalled stylesheet after 10 s, and at the client's stop, which removes what it prepared

### `packages/chord/test/node/web/styles.test.ts` (7)

이유: skipIf(CHROMIUM === undefined)

- a page's plugin stylesheets inserts a plugin's new stylesheet beside its old one: the cascade between plugins stays
- a page's plugin stylesheets loads a slow new stylesheet before the reload: a renamed class is styled in its first frame, the old one never missing
- a page's plugin stylesheets loads a stylesheet that failed at the page's first load (HTTP 503) again with the next update
- a page's plugin stylesheets never shows the new stylesheet of a plugin whose new script fails, not while another plugin's loads either
- a page's plugin stylesheets reports a stylesheet that fails, applies the new code, and loads the stylesheet again with the next update
- a page's plugin stylesheets shows UI an object contributes unstyled while that object restarts (known limitation)
- a page's plugin stylesheets tries a failed plugin's script again at a reconnect, with its stylesheet, never one without the other

### `packages/chord/test/node/workers/lock.test.ts` (2)

이유: skipIf(!LOCKS) ; skipIf(!FLOCK) ; skipIf(!ABSTRACT) ; skipIf(!LOCKS || process.platform === "win32") ; skipIf(process.platform === "win32") ; skipIf(process.platform !== "darwin") ; skipIf(LOCKS)

- a platform without process locks (AIX, SunOS) refuses a take, naming the platform
- processLockState rejects a probe aborted while its connect runs, and leaves no listener

### `packages/coding-agent/test/agent-session-branching.test.ts` (3)

이유: skipIf(!API_KEY)

- AgentSession forking should allow forking from single message
- AgentSession forking should fork from middle of conversation
- AgentSession forking should support in-memory forking in --no-session mode

### `packages/coding-agent/test/agent-session-compaction.test.ts` (5)

이유: skipIf(!API_KEY)

- AgentSession compaction e2e should emit compaction events during manual compaction
- AgentSession compaction e2e should maintain valid session state after compaction
- AgentSession compaction e2e should persist compaction to session file
- AgentSession compaction e2e should trigger manual compaction via compact()
- AgentSession compaction e2e should work with --no-session mode (in-memory only)

### `packages/coding-agent/test/agent-session-tree-navigation.test.ts` (10)

이유: skipIf(!API_KEY)

- AgentSession tree navigation - branch scenarios should navigate between branches correctly
- AgentSession tree navigation e2e should attach summary to correct parent when navigating to nested user message
- AgentSession tree navigation e2e should attach summary to selected node when navigating to assistant message
- AgentSession tree navigation e2e should create branch summary when navigating with summarize=true
- AgentSession tree navigation e2e should handle abort during summarization
- AgentSession tree navigation e2e should handle navigation to same position (no-op)
- AgentSession tree navigation e2e should navigate to non-user message without editor text
- AgentSession tree navigation e2e should navigate to user message and put text in editor
- AgentSession tree navigation e2e should not create summary when navigating without summarize option
- AgentSession tree navigation e2e should support custom summarization instructions

### `packages/coding-agent/test/bash-close-hang-windows.test.ts` (2)

이유: skipIf(process.platform !== "win32")

- Windows child-process close handling bash tool resolves after the shell exits even if inherited stdio handles stay open
- Windows child-process close handling executeBash resolves after the shell exits even if inherited stdio handles stay open

### `packages/coding-agent/test/compaction-extensions.test.ts` (8)

이유: skipIf(!API_KEY)

- Compaction extensions should allow extensions to cancel compaction
- Compaction extensions should allow extensions to provide custom compaction
- Compaction extensions should call multiple extensions in order
- Compaction extensions should continue with default compaction if extension throws error
- Compaction extensions should emit before_compact and compact events
- Compaction extensions should include entries in compact event after compaction is saved
- Compaction extensions should pass correct data in before_compact event
- Compaction extensions should use extension compaction even with different values

### `packages/coding-agent/test/compaction.test.ts` (2)

이유: skipIf(!process.env.ANTHROPIC_OAUTH_TOKEN)

- LLM summarization should generate a compaction result for the large session
- LLM summarization should produce valid session after compaction

### `packages/coding-agent/test/model-catalog-protocol.test.ts` (1)

이유: needs outbound network; the run blocks it (scripts/network-tests.json). Runs and passes without the block.

- model catalog protocol with the current client negotiates the catalog for its version and reaches the OpenRouter API

### `packages/coding-agent/test/paths.test.ts` (1)

이유: runIf(process.platform === "win32")

- normalizeWindowsShellPath is applied by normal path handling on Windows

### `packages/coding-agent/test/powershell-tool.test.ts` (6)

이유: runIf(process.platform === "win32") ; skipIf(process.platform !== "win32") ; skipIf(!shellPath)

- powershell exit codes reports PowerShell 7 exit codes with powershell.exe
- powershell exit codes reports PowerShell 7 exit codes with pwsh.exe
- powershell resolution looks PowerShell up again when the one found is gone
- powershell resolution looks PowerShell up once per operations instance while it exists
- powershell tool executes PowerShell commands with UTF-8 output
- powershell tool turns PowerShell 7 telemetry off unless the env sets it

### `packages/coding-agent/test/resource-loader.test.ts` (1)

이유: runIf(process.platform === "win32")

- DefaultResourceLoader loadProjectContextFiles - same file through different paths should load the global context once when the agent dir differs from disk only in casing

### `packages/coding-agent/test/rpc.test.ts` (18)

이유: skipIf(!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_OAUTH_TOKEN)

- RPC mode should add bash output to context
- RPC mode should create new session
- RPC mode should cycle thinking level
- RPC mode should execute bash command
- RPC mode should export to HTML
- RPC mode should get available models
- RPC mode should get available thinking levels
- RPC mode should get last assistant text
- RPC mode should get session entries with since cursor
- RPC mode should get session stats
- RPC mode should get session tree
- RPC mode should get state
- RPC mode should handle manual compaction
- RPC mode should include bash output in LLM context
- RPC mode should retain pre-compaction entries in get_entries
- RPC mode should save messages to session file
- RPC mode should set and get session name
- RPC mode should set and get thinking level

### `packages/coding-agent/test/shell-config-cache.test.ts` (1)

이유: runIf(hasMsixPwsh)

- cacheShellConfig on Windows keeps a Store (MSIX) PowerShell alias

### `packages/coding-agent/test/suite/regressions/3302-find-path-glob.test.ts` (1)

이유: runIf(process.platform === "win32") ; runIf(process.platform !== "win32")

- issue #3302 find returns no results for path-based glob patterns Windows backslash patterns match like forward-slash patterns

### `packages/durable/test/env-node.test.ts` (1)

이유: skipIf(process.platform === "win32") ; skipIf(process.platform === "win32" && !existsSync(`${process.env.ProgramFiles}\\Git\\bin\\bash.exe`)) ; skipIf(process.platform !== "win32")

- NodeExecutionEnv shell settles after the shell exits when a detached descendant retains inherited stdio

### `packages/durable/test/harness-compaction.test.ts` (1)

이유: skipIf(ON_STORE_STORAGE)

- compaction recovery resumes a retry backoff after reopen

### `packages/durable/test/harness-generation-recovery.test.ts` (3)

이유: skipIf(ON_STORE_STORAGE)

- generation recovery polls a checkpoint stored without a thinking level and records none
- generation recovery resumes a retry backoff after reopen
- generation recovery sleeps again for a retry stored as a running phase by an earlier version

### `packages/durable/test/harness-read-only.test.ts` (1)

이유: skipIf(ON_STORE_STORAGE)

- read-only Harness refuses to create the root of an empty storage

### `packages/durable/test/provider-session-cache-e2e.test.ts` (1)

이유: skipIf(!codexToken)

- Durable provider session cache e2e reuses the Codex prompt cache across Durable turns (2번)

### `packages/durable/test/system-order-cache-e2e.test.ts` (1)

이유: skipIf(!anthropicToken)

- Durable system message order e2e keeps the prompt cache across a tool change only when the system message leads (2번)

### `packages/durable/test/tools.test.ts` (1)

이유: skipIf(process.platform === "win32") ; runIf(process.platform === "win32")

- durable tools powershell runs real PowerShell with UTF-8 output (2번)

### `packages/env/test/agent-launchd.test.ts` (2)

이유: runIf(process.platform === "darwin" && process.env.PI_ENV_TEST_LAUNCHD === "1")

- pi-env install (launchd) installs a LaunchAgent that connects, and uninstalls it
- pi-env install (launchd) starts the agent through the Pi Roam app

### `packages/env/test/differential.test.ts` (1)

이유: skipIf(process.platform === "win32") ; skipIf(process.platform !== "linux" && process.platform !== "android")

- RemoteExecutionEnv against NodeExecutionEnv lists names that are not UTF-8 like Node

### `packages/env/test/ssh-external.test.ts` (1)

이유: skipIf(host === undefined)

- SSH to this machine's server reaches the remote system through its default shell

### `packages/env/test/terminal.test.ts` (2)

이유: skipIf(windows) ; runIf(windows)

- openTerminal passes a program's escape sequences through as written
- openTerminal runs a program in a Windows console with input, resizing and its exit code

### `packages/schema/test/coerce-typebox.test.ts` (2)

이유: skip (unconditional in the file)

- Value.Convert.Any Should Convert 8
- Value.Convert.Null Should Convert 18
