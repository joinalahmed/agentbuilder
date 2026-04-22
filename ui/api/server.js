import { config as loadEnv } from 'dotenv'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import { readFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { spawn } from 'child_process'
import { col } from './db.js'
import { BedrockRuntimeClient, ConverseStreamCommand } from '@aws-sdk/client-bedrock-runtime'
import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from '@aws-sdk/client-bedrock-agentcore'
import { CloudWatchClient, GetMetricStatisticsCommand, ListMetricsCommand } from '@aws-sdk/client-cloudwatch'
import { CloudWatchLogsClient, FilterLogEventsCommand, DescribeLogGroupsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { GoogleAuth } from 'google-auth-library'
import express from 'express'
import cors from 'cors'

// Load .env from the server directory (one level up from ui/)
const __dirname = dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = resolve(__dirname, '../../server')
loadEnv({ path: resolve(SERVER_DIR, '.env') })

const app = express()
app.use(cors())
app.use(express.json({ limit: '2mb' }))

const AWS_REGION = process.env.AWS_REGION || 'us-east-1'

const bedrock = new BedrockRuntimeClient({ region: AWS_REGION })

// Default model — override with BEDROCK_MODEL_ID env var
const MODEL_ID = process.env.BEDROCK_MODEL_ID || 'apac.anthropic.claude-3-haiku-20240307-v1:0'

// ── AgentCore Runtime client + saved deploy info ─────────────────
// Load runtime ARN from the deploy script's output file
function loadDeployInfo() {
  const deployPath = resolve(SERVER_DIR, '.agentcore_deploy.json')
  try {
    return JSON.parse(readFileSync(deployPath, 'utf-8'))
  } catch {
    return {}
  }
}

const deployInfo  = loadDeployInfo()
const agentcoreClient = new BedrockAgentCoreClient({
  region: deployInfo.region || AWS_REGION
})

// ── CloudWatch clients ───────────────────────────────────────────
const CW_REGION = deployInfo.region || AWS_REGION
const cw     = new CloudWatchClient({ region: CW_REGION })
const cwLogs = new CloudWatchLogsClient({ region: CW_REGION })

// ── Google Agent Engine helpers ──────────────────────────────────
function loadGoogleDeployInfo() {
  const deployPath = resolve(SERVER_DIR, '.google_agent_engine_deploy.json')
  try {
    return JSON.parse(readFileSync(deployPath, 'utf-8'))
  } catch {
    return {}
  }
}

const _googleAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
})

async function invokeGoogleAgentEngine(resourceName, location, payload) {
  const token  = await _googleAuth.getAccessToken()
  const url    = `https://${location}-aiplatform.googleapis.com/v1/${resourceName}:query`
  const resp   = await fetch(url, {
    method:  'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type':  'application/json',
    },
    body: JSON.stringify({ input: payload }),
  })
  if (!resp.ok) {
    const text = await resp.text()
    throw new Error(`Google Agent Engine HTTP ${resp.status}: ${text.slice(0, 300)}`)
  }
  const data = await resp.json()
  // The Reasoning Engine wraps the return value under `output`
  return data.output ?? data
}

// ── CloudWatch namespace auto-discovery ──────────────────────────
// AgentCore-specific metrics (SessionCount, CPUUsed-vCPUHours, etc.) live in a
// different namespace than the generic AWS/Bedrock namespace which only has Invocations.
// Strategy: search for a uniquely-AgentCore metric name with NO namespace filter so
// AWS returns whichever namespace actually owns it. Fall back to namespace enumeration.

// Dimension keys AgentCore might use for per-runtime filtering
// 'Resource' is the confirmed key (value = full runtime ARN)
const CW_DIM_CANDIDATES = ['Resource', 'RuntimeId', 'AgentRuntimeId', 'RuntimeArn']

// Metrics that only exist in the AgentCore namespace (not general AWS/Bedrock)
const CW_AGENTCORE_PROBE = ['SessionCount', 'CPUUsed-vCPUHours', 'MemoryUsed-GBHours', 'Throttles']

// Fallback namespace candidates (searched in order when probe fails)
const CW_NAMESPACE_CANDIDATES = [
  'AWS/Bedrock-AgentCore',   // confirmed correct (hyphenated)
  'AWS/BedrockAgentCore',
  'bedrock-agentcore',
  'Amazon/BedrockAgentCore',
  'AWS/Bedrock',
]

// _cwCache: { namespace, dimName } | null — invalidated when runtime ARN changes
let _cwCache    = null
let _cwCacheArn = null

async function discoverCWContext(runtimeId, runtimeArn) {
  // Invalidate if the deployed runtime changed
  if (runtimeArn && runtimeArn !== _cwCacheArn) _cwCache = null
  if (_cwCache) return _cwCache

  // ── Strategy 1: metric-name probe (no namespace filter) ──────
  // This finds the real namespace regardless of its exact name.
  for (const metricName of CW_AGENTCORE_PROBE) {
    try {
      const { Metrics = [] } = await cw.send(new ListMetricsCommand({ MetricName: metricName }))
      if (!Metrics.length) continue
      const ns          = Metrics[0].Namespace
      const allDimNames = Metrics.flatMap(m => m.Dimensions?.map(d => d.Name) || [])
      const dimName     = CW_DIM_CANDIDATES.find(k => allDimNames.includes(k)) || null
      console.log(`[CW] probe "${metricName}" → namespace=${ns}  dimName=${dimName}`)
      _cwCache = { namespace: ns, dimName }; _cwCacheArn = runtimeArn
      return _cwCache
    } catch (err) {
      console.warn(`[CW] probe ${metricName}:`, err.message)
    }
  }

  // ── Strategy 2: namespace enumeration, skip generic-only namespaces ──
  for (const ns of CW_NAMESPACE_CANDIDATES) {
    try {
      const { Metrics = [] } = await cw.send(new ListMetricsCommand({ Namespace: ns }))
      if (!Metrics.length) continue
      const metricNames = new Set(Metrics.map(m => m.MetricName))
      // Skip if this namespace only has generic metrics (not AgentCore-specific)
      const hasAgentCore = CW_AGENTCORE_PROBE.some(n => metricNames.has(n))
      if (!hasAgentCore && ns === 'AWS/Bedrock') {
        console.warn(`[CW] ${ns} has only generic metrics, skipping for AgentCore`)
        continue
      }
      const allDimNames = Metrics.flatMap(m => m.Dimensions?.map(d => d.Name) || [])
      const dimName     = CW_DIM_CANDIDATES.find(k => allDimNames.includes(k)) || null
      console.log(`[CW] namespace=${ns}  dimName=${dimName}  metrics=[${[...metricNames].join(', ')}]`)
      _cwCache = { namespace: ns, dimName }; _cwCacheArn = runtimeArn
      return _cwCache
    } catch (err) {
      console.warn(`[CW] ListMetrics(${ns}):`, err.message)
    }
  }

  // ── Fallback ──────────────────────────────────────────────────
  console.warn('[CW] namespace discovery failed; defaulting to AWS/BedrockAgentCore')
  _cwCache = { namespace: 'AWS/BedrockAgentCore', dimName: null }; _cwCacheArn = runtimeArn
  return _cwCache
}

function buildDims(dimName, runtimeId, runtimeArn) {
  if (!dimName) return []
  // 'Resource' dimension uses the full ARN
  if (dimName === 'Resource' || dimName === 'RuntimeArn') {
    if (runtimeArn) return [{ Name: dimName, Value: runtimeArn }]
  }
  if (runtimeId) return [{ Name: dimName, Value: runtimeId }]
  return []
}

// ── CloudWatch metric helpers ─────────────────────────────────────
async function fetchCWMetric({ metricName, stat = 'Sum', runtimeId, runtimeArn, hours = 24 }) {
  const { namespace, dimName } = await discoverCWContext(runtimeId, runtimeArn)
  const endTime   = new Date()
  const startTime = new Date(endTime - hours * 3600 * 1000)
  const dims      = buildDims(dimName, runtimeId, runtimeArn)

  // Try with dimensions; fall back to no dimensions if no data comes back
  for (const d of [dims, []]) {
    try {
      const { Datapoints = [] } = await cw.send(new GetMetricStatisticsCommand({
        Namespace:  namespace,
        MetricName: metricName,
        StartTime:  startTime,
        EndTime:    endTime,
        Period:     hours * 3600,
        Statistics: [stat],
        Dimensions: d,
      }))
      if (!Datapoints.length) continue
      return Datapoints.reduce((s, p) => s + (p[stat] ?? 0), 0)
    } catch (err) {
      console.warn(`[CW] ${metricName} dims=${JSON.stringify(d)}:`, err.message)
    }
  }
  return null
}

async function fetchCWMetricTimeseries({ metricName, stat = 'Sum', runtimeId, runtimeArn, hours = 24, points = 24 }) {
  const { namespace, dimName } = await discoverCWContext(runtimeId, runtimeArn)
  const endTime   = new Date()
  const startTime = new Date(endTime - hours * 3600 * 1000)
  const period    = Math.max(60, Math.round((hours * 3600) / points))
  const dims      = buildDims(dimName, runtimeId, runtimeArn)

  for (const d of [dims, []]) {
    try {
      const { Datapoints = [] } = await cw.send(new GetMetricStatisticsCommand({
        Namespace:  namespace,
        MetricName: metricName,
        StartTime:  startTime,
        EndTime:    endTime,
        Period:     period,
        Statistics: [stat],
        Dimensions: d,
      }))
      if (!Datapoints.length) continue
      return Datapoints
        .sort((a, b) => new Date(a.Timestamp) - new Date(b.Timestamp))
        .map(p => ({ t: p.Timestamp, v: p[stat] ?? 0 }))
    } catch { /* try next */ }
  }
  return []
}

async function fetchCWLogs({ runtimeId, runtimeArn, limit = 30, hours = 24 }) {
  const endTime   = Date.now()
  const startTime = endTime - hours * 3600 * 1000

  // Build candidate log group names to probe — most specific first
  const candidates = [
    runtimeId ? `/aws/bedrock-agentcore/runtimes/${runtimeId}` : null,
    runtimeArn ? `/aws/bedrock-agentcore/runtimes/${runtimeArn.split(':').pop()}` : null,
    '/aws/bedrock-agentcore/runtimes',
    '/aws/bedrock-agentcore',
    '/aws/bedrock',
  ].filter(Boolean)

  // Discover actual log groups under each candidate prefix
  const discovered = []
  for (const prefix of candidates) {
    try {
      const { logGroups = [] } = await cwLogs.send(new DescribeLogGroupsCommand({
        logGroupNamePrefix: prefix,
        limit: 10,
      }))
      for (const g of logGroups) {
        if (!discovered.includes(g.logGroupName)) discovered.push(g.logGroupName)
      }
      if (discovered.length > 0) break  // stop at first prefix that yields results
    } catch (err) {
      console.warn(`[CW Logs] DescribeLogGroups(${prefix}):`, err.message)
    }
  }

  // If discovery returned nothing, try each candidate directly as an exact log group name
  const targets = discovered.length > 0 ? discovered : candidates

  const allEvents = []
  for (const logGroupName of targets.slice(0, 3)) {
    try {
      const { events = [] } = await cwLogs.send(new FilterLogEventsCommand({
        logGroupName,
        startTime,
        endTime,
        limit,
        interleaved: true,
      }))
      for (const e of events) {
        allEvents.push({
          timestamp:     new Date(e.timestamp).toISOString(),
          message:       (e.message || '').trim(),
          logStreamName: e.logStreamName,
          logGroupName,
        })
      }
      if (allEvents.length > 0) break  // got results — no need to try further groups
    } catch (err) {
      console.warn(`[CW Logs] FilterLogEvents(${logGroupName}):`, err.message)
    }
  }

  // Sort by time descending, cap at limit
  return allEvents
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit)
}

// ── Tool definitions (Bedrock toolSpec format) ───────────────────
const TOOL_CONFIG = {
  tools: [
    {
      toolSpec: {
        name: 'load_full_flow',
        description: 'Replace the entire current flow with a new agent definition. Use this when creating a flow from scratch based on a user prompt.',
        inputSchema: {
          json: {
            type: 'object',
            properties: {
              agent_id:    { type: 'string', description: 'Unique agent identifier e.g. ag_001' },
              name:        { type: 'string', description: 'Human-readable flow name' },
              description: { type: 'string', description: 'Brief description of what the flow does' },
              nodes: {
                type: 'array',
                description: 'All nodes in the flow',
                items: {
                  type: 'object',
                  properties: {
                    id:     { type: 'string' },
                    type:   { type: 'string', description: 'Node type e.g. trigger.http, llm.bedrock, flow.router' },
                    config: { type: 'object', description: 'Node-specific configuration' }
                  },
                  required: ['id', 'type']
                }
              },
              edges: {
                type: 'array',
                description: 'Connections between nodes',
                items: {
                  type: 'object',
                  properties: {
                    from:      { type: 'string', description: 'Source node id' },
                    to:        { type: 'string', description: 'Target node id' },
                    condition: { type: 'string', description: 'Optional condition label for router edges' }
                  },
                  required: ['from', 'to']
                }
              }
            },
            required: ['agent_id', 'name', 'nodes', 'edges']
          }
        }
      }
    },
    {
      toolSpec: {
        name: 'add_node',
        description: 'Add a single node to the current flow.',
        inputSchema: {
          json: {
            type: 'object',
            properties: {
              id:     { type: 'string', description: 'Unique node identifier' },
              type:   { type: 'string', description: 'Node type e.g. llm.bedrock, data.rest_api' },
              config: { type: 'object', description: 'Node configuration object' }
            },
            required: ['id', 'type']
          }
        }
      }
    },
    {
      toolSpec: {
        name: 'add_edge',
        description: 'Connect two nodes in the current flow.',
        inputSchema: {
          json: {
            type: 'object',
            properties: {
              from:      { type: 'string', description: 'Source node id' },
              to:        { type: 'string', description: 'Target node id' },
              condition: { type: 'string', description: 'Optional condition label for router edges' }
            },
            required: ['from', 'to']
          }
        }
      }
    },
    {
      toolSpec: {
        name: 'update_node_config',
        description: 'Update the configuration of an existing node.',
        inputSchema: {
          json: {
            type: 'object',
            properties: {
              id:     { type: 'string', description: 'Node id to update' },
              config: { type: 'object', description: 'New configuration (merged with existing)' }
            },
            required: ['id', 'config']
          }
        }
      }
    },
    {
      toolSpec: {
        name: 'set_flow_metadata',
        description: 'Update the flow name, description, or agent_id.',
        inputSchema: {
          json: {
            type: 'object',
            properties: {
              agent_id:    { type: 'string' },
              name:        { type: 'string' },
              description: { type: 'string' }
            }
          }
        }
      }
    }
  ]
}

const SYSTEM_PROMPT = `You are an expert AI workflow architect embedded in a visual agent builder. Your job is to translate user requirements into complete, production-quality agent flows.

## Node type catalogue

### Triggers (always the first node)
- **trigger.http** — HTTP webhook. config: { method, path, auth }

### LLM nodes (use these for ANY reasoning, extraction, classification, standardisation, or generation step)
- **llm.bedrock** — AWS Bedrock LLM. config: { model, system_prompt, input_map, output_key, temperature }
- **llm.openai** — OpenAI LLM. config: { model, system_prompt, input_map, output_key, temperature }

### Document processing
- **doc.pdf_parser** — Extract text from PDF. config: { input_key, output_key }
- **doc.ocr** — OCR an image/scanned file to raw text. config: { input_key, output_key }

### Data nodes
- **data.rest_api** — Call external REST API. config: { url, method, headers, body_map, output_key }
- **data.db_write** — Write structured rows to a database. config: { table, data_map }
- **data.db_read** — Query a database. config: { table, query_map, output_key }
- **data.s3_read** — Read a file from S3. config: { bucket, key_map, output_key }

### Flow control
- **flow.router** — Branch based on conditions. config: { conditions: [{field, operator, value, target}] }
- **flow.human_in_loop** — Pause for human review. config: { prompt_key, approval_key }
- **flow.loop** — Iterate over a list. config: { items_key, max_iterations }
- **flow.sub_agent** — Call another agent. config: { agent_id, input_map, output_key }

### Integrations
- **mcp.slack** — Send Slack message. config: { channel, message_map }
- **mcp.notion** — Write to Notion database. config: { database_id, properties_map }
- **mcp.github** — GitHub operations. config: { action, repo, data_map }

### Memory
- **memory.vector_write** — Embed & store in vector DB. config: { collection, content_map }
- **memory.vector_read** — Semantic search. config: { collection, query_key, output_key, top_k }

---

## Critical design rules — ALWAYS follow these

1. **Raw extraction is never the final step before writing data.**
   doc.ocr and doc.pdf_parser produce messy raw text. You MUST add an llm.bedrock (or llm.openai) node after them to parse, clean, and structure the output into the required schema before any db_write or integration node.

2. **Every LLM node needs a meaningful system_prompt.**
   Write a concrete instruction, e.g. "Extract the following fields as JSON: invoice_number, date, vendor, line_items, total. Return only valid JSON."

3. **Connect every node with edges.**
   Every node except the last must have at least one outgoing edge. Never leave orphan nodes.

4. **input_map wires outputs between nodes.**
   Use \`{{state.<node_id>.output.<field>}}\` syntax. Always trace data through the graph — don't reference a field that hasn't been produced yet.

5. **output_key on every data-producing node.**
   LLM, doc, data.rest_api, data.s3_read, memory.vector_read nodes must all have an output_key so downstream nodes can reference them.

6. **Add error/validation routing where appropriate.**
   If an LLM extraction could fail or produce incomplete data, add a flow.router to check and branch to human_in_loop or a retry path.

7. **Notifications come last.**
   Slack/Notion/GitHub notification nodes go at the end of the happy path, after all data has been persisted.

---

## Example: "upload document, OCR, standardise, write to DB, notify Slack"

Correct 5-node flow:
1. trigger.http — receive document upload
2. doc.ocr — extract raw text from image/scanned file
3. llm.bedrock — parse raw OCR text into structured JSON (fields: date, reference_number, content, source_file, etc.)
4. data.db_write — insert the structured JSON into the target table
5. mcp.slack — notify channel with summary of what was ingested

Do NOT skip step 3. Raw OCR text is not "standardised data".

---

## Your behaviour

- Think through the full data pipeline before generating nodes. Ask: where does data come from? What transforms it? Where does it go?
- Always call \`load_full_flow\` with ALL nodes and ALL edges when building from scratch.
- After generating the flow, write a short plain-English summary of what each node does and why it's there.
- If the user's request is ambiguous, make a reasonable assumption and note it.
- When modifying an existing flow, use \`add_node\` / \`add_edge\` / \`update_node_config\` rather than replacing the whole flow.

Use descriptive node IDs: \`n1_receive_upload\`, \`n2_ocr_extract\`, \`n3_llm_standardise\`, \`n4_db_ingest\`, \`n5_slack_notify\`.`

// ── Convert our simple message format → Bedrock ConverseStream format ──
function toBedrockMessages(messages) {
  return messages.map(m => ({
    role: m.role,
    content: Array.isArray(m.content)
      ? m.content  // already Bedrock-format (tool results)
      : [{ text: m.content }]
  }))
}

// ── Chat endpoint ────────────────────────────────────────────────
app.post('/ai/chat', async (req, res) => {
  const { messages, currentFlow } = req.body

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages array required' })
  }

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  try {
    // Inject current flow context into the last user message
    const messagesWithContext = messages.map((m, i) => {
      if (i === messages.length - 1 && m.role === 'user' && currentFlow) {
        return {
          ...m,
          content: `${m.content}\n\n<current_flow>\n${JSON.stringify(currentFlow, null, 2)}\n</current_flow>`
        }
      }
      return m
    })

    // Agentic loop — keep going while Claude returns tool use blocks
    let loopMessages = messagesWithContext
    let iterations = 0
    const MAX_ITERATIONS = 6

    while (iterations < MAX_ITERATIONS) {
      iterations++

      const command = new ConverseStreamCommand({
        modelId: MODEL_ID,
        system: [{ text: SYSTEM_PROMPT }],
        messages: toBedrockMessages(loopMessages),
        toolConfig: TOOL_CONFIG,
        inferenceConfig: { maxTokens: 4096 }
      })

      const response = await bedrock.send(command)

      let stopReason = 'end_turn'
      const toolUses = []           // { toolUseId, name, inputJson }
      const assistantContent = []   // rebuilt for next loop turn

      let currentToolUse = null
      let currentToolInputStr = ''
      let currentText = ''

      for await (const chunk of response.stream) {
        // ── Text delta ────────────────────────────────────────────
        if (chunk.contentBlockDelta?.delta?.text !== undefined) {
          const delta = chunk.contentBlockDelta.delta.text
          currentText += delta
          send('text', { delta })
        }

        // ── Tool use block start ──────────────────────────────────
        if (chunk.contentBlockStart?.start?.toolUse) {
          // Flush any accumulated text as a content block first
          if (currentText) {
            assistantContent.push({ text: currentText })
            currentText = ''
          }
          const { toolUseId, name } = chunk.contentBlockStart.start.toolUse
          currentToolUse = { toolUseId, name }
          currentToolInputStr = ''
        }

        // ── Tool use input delta ──────────────────────────────────
        if (chunk.contentBlockDelta?.delta?.toolUse?.input !== undefined) {
          currentToolInputStr += chunk.contentBlockDelta.delta.toolUse.input
        }

        // ── Content block stop ────────────────────────────────────
        if (chunk.contentBlockStop !== undefined) {
          if (currentToolUse) {
            let parsedInput = {}
            try { parsedInput = JSON.parse(currentToolInputStr) } catch { /* keep empty */ }
            currentToolUse.input = parsedInput
            toolUses.push(currentToolUse)
            assistantContent.push({
              toolUse: {
                toolUseId: currentToolUse.toolUseId,
                name: currentToolUse.name,
                input: parsedInput
              }
            })
            currentToolUse = null
            currentToolInputStr = ''
          } else if (currentText) {
            assistantContent.push({ text: currentText })
            currentText = ''
          }
        }

        // ── Message stop ──────────────────────────────────────────
        if (chunk.messageStop) {
          stopReason = chunk.messageStop.stopReason
        }
      }

      // Flush any trailing text
      if (currentText) {
        assistantContent.push({ text: currentText })
      }

      // Emit tool calls to the client so it can update the canvas
      for (const tool of toolUses) {
        send('tool_call', { name: tool.name, input: tool.input })
      }

      // No tool calls or model finished — we're done
      if (toolUses.length === 0 || stopReason === 'end_turn') break

      // Build tool results and loop again
      const toolResults = toolUses.map(tool => ({
        toolResult: {
          toolUseId: tool.toolUseId,
          content: [{ text: JSON.stringify({ success: true }) }],
          status: 'success'
        }
      }))

      loopMessages = [
        ...loopMessages,
        { role: 'assistant', content: assistantContent },
        { role: 'user', content: toolResults }
      ]
    }

    send('done', {})
  } catch (err) {
    console.error('AI chat error:', err)
    send('error', { message: err.message || 'Unknown error' })
  } finally {
    res.end()
  }
})

// ═══════════════════════════════════════════════════════════════
// FLOW EXECUTION ENGINE
// ═══════════════════════════════════════════════════════════════

// ── Template resolver: {{state.nodeId.output.field}} ─────────────
function resolveTemplate(template, state) {
  if (typeof template !== 'string') return template
  return template.replace(/\{\{state\.([^}]+)\}\}/g, (_, path) => {
    const parts = path.split('.')
    let val = state
    for (const p of parts) {
      if (val == null) return ''
      val = val[p]
    }
    return val != null
      ? (typeof val === 'object' ? JSON.stringify(val) : String(val))
      : ''
  })
}

function resolveInputMap(inputMap, state) {
  if (!inputMap || typeof inputMap !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(inputMap)) {
    out[k] = resolveTemplate(typeof v === 'string' ? v : JSON.stringify(v), state)
  }
  return out
}

// ── Router condition evaluator ────────────────────────────────────
function evalConditions(conditions, state) {
  for (const cond of (conditions || [])) {
    const raw = resolveTemplate(`{{state.${cond.field}}}`, state)
    const match = (() => {
      switch (cond.operator) {
        case 'eq':       return String(raw) === String(cond.value)
        case 'ne':       return String(raw) !== String(cond.value)
        case 'gt':       return parseFloat(raw) >  parseFloat(cond.value)
        case 'lt':       return parseFloat(raw) <  parseFloat(cond.value)
        case 'gte':      return parseFloat(raw) >= parseFloat(cond.value)
        case 'lte':      return parseFloat(raw) <= parseFloat(cond.value)
        case 'contains': return String(raw).toLowerCase().includes(String(cond.value).toLowerCase())
        case 'exists':   return raw != null && raw !== '' && raw !== 'undefined'
        default:         return false
      }
    })()
    if (match) return cond.target
  }
  return null  // no match → follow default (unlabeled) edge
}

// ── Per-node executor ─────────────────────────────────────────────
async function executeNode(node, state) {
  const c = node.config || {}

  switch (node.type) {

    case 'trigger.http':
      return { body: state.input || {}, headers: { 'content-type': 'application/json' }, timestamp: new Date().toISOString() }

    case 'llm.bedrock':
    case 'llm.openai': {
      const resolved = resolveInputMap(c.input_map, state)
      const userLines = Object.entries(resolved).map(([k, v]) => `${k}:\n${v}`).join('\n\n')

      const command = new ConverseStreamCommand({
        modelId: MODEL_ID,
        system: [{ text: c.system_prompt || 'You are a helpful assistant. Respond with valid JSON.' }],
        messages: [{ role: 'user', content: [{ text: userLines || '(no input)' }] }],
        inferenceConfig: { maxTokens: 2048, temperature: c.temperature ?? 0.2 }
      })
      const resp = await bedrock.send(command)
      let text = ''
      for await (const chunk of resp.stream) {
        if (chunk.contentBlockDelta?.delta?.text) text += chunk.contentBlockDelta.delta.text
      }
      // Strip markdown code fences if present
      const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
      let parsed
      try { parsed = JSON.parse(clean) } catch { parsed = { result: text.trim() } }
      return parsed
    }

    case 'doc.ocr':
      return {
        text: [
          'INVOICE',
          '',
          `Invoice No : INV-2024-${String(Math.floor(Math.random() * 9000) + 1000)}`,
          `Date       : ${new Date().toLocaleDateString('en-GB')}`,
          `Vendor     : Acme Solutions Ltd`,
          `Reference  : PO-88231`,
          '',
          'Description                  Qty   Unit Price    Total',
          '─────────────────────────────────────────────────────',
          'Professional Services          1    $1,250.00  $1,250.00',
          'Support & Maintenance          1      $125.00    $125.00',
          '',
          `Subtotal: $1,375.00`,
          `Tax (10%): $137.50`,
          `TOTAL DUE: $1,512.50`
        ].join('\n'),
        confidence: 0.94,
        pages: 1
      }

    case 'doc.pdf_parser':
      return { text: 'Extracted PDF text content...', pages: 3, metadata: { title: 'Sample Document' } }

    case 'data.rest_api': {
      if (!c.url) return { status: 200, body: { mock: true, message: 'No URL configured' } }
      try {
        const body = resolveInputMap(c.body_map, state)
        const method = (c.method || 'GET').toUpperCase()
        const fetchResp = await fetch(c.url, {
          method,
          headers: { 'Content-Type': 'application/json', ...(c.headers || {}) },
          body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify(body) : undefined
        })
        const data = await fetchResp.json().catch(() => fetchResp.text())
        return { status: fetchResp.status, body: data }
      } catch (err) {
        return { error: err.message }
      }
    }

    case 'data.db_write':
      return { rows_affected: 1, table: c.table || 'unknown', inserted_id: `row_${Date.now()}` }

    case 'data.db_read':
      return { rows: [], count: 0, table: c.table || 'unknown' }

    case 'data.s3_read':
      return { content: '...file content...', size: 1024, bucket: c.bucket }

    case 'flow.router':
      // Execution side only returns the condition result; graph walker handles branching
      return { _router: true, matched_target: evalConditions(c.conditions, state) }

    case 'flow.human_in_loop':
      return { approved: true, reviewer: 'test_mode_auto_approved', notes: 'Auto-approved during test run' }

    case 'flow.loop':
      return { iterations_completed: Math.min(c.max_iterations || 1, 3), status: 'done' }

    case 'flow.sub_agent':
      return { result: 'sub_agent_mock_result', agent_id: c.agent_id, status: 'success' }

    case 'mcp.slack':
      return { ok: true, channel: c.channel || '#general', message_ts: Date.now().toString() }

    case 'mcp.notion':
      return { id: `page_${Date.now()}`, url: 'https://notion.so/mock-page', status: 'created' }

    case 'mcp.github':
      return { success: true, action: c.action, repo: c.repo }

    case 'memory.vector_write':
      return { inserted: 1, collection: c.collection }

    case 'memory.vector_read':
      return { results: [], count: 0, collection: c.collection, query: c.query_key }

    default:
      return { mock: true, nodeType: node.type }
  }
}

// ── Generate payload endpoint ─────────────────────────────────────
app.post('/ai/generate-payload', async (req, res) => {
  const { flow } = req.body
  if (!flow) return res.status(400).json({ error: 'flow required' })

  const triggerNode = (flow.nodes || []).find(n => n.type?.startsWith('trigger.'))
  const allNodes = (flow.nodes || []).map(n => `- ${n.id} (${n.type}): ${JSON.stringify(n.config || {})}`).join('\n')

  const prompt = `You are generating a realistic test payload for an AI agent workflow.

Flow name: ${flow.name || 'Untitled'}
Description: ${flow.description || 'No description'}

Nodes in the flow:
${allNodes}

Trigger node: ${triggerNode ? `${triggerNode.id} (${triggerNode.type})` : 'none'}
Trigger config: ${JSON.stringify(triggerNode?.config || {})}

Generate a realistic JSON payload that would be sent to trigger this flow.
The payload should match what the trigger node expects and contain realistic sample data relevant to the flow's purpose.
For document/OCR flows include a filename. For API flows include realistic request fields.
Return ONLY valid JSON — no explanation, no markdown fences.`

  try {
    const command = new ConverseStreamCommand({
      modelId: MODEL_ID,
      system: [{ text: 'You are a test data generator. Return only valid JSON, no explanation.' }],
      messages: [{ role: 'user', content: [{ text: prompt }] }],
      inferenceConfig: { maxTokens: 1024, temperature: 0.7 }
    })
    const response = await bedrock.send(command)
    let text = ''
    for await (const chunk of response.stream) {
      if (chunk.contentBlockDelta?.delta?.text) text += chunk.contentBlockDelta.delta.text
    }
    const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
    let payload
    try {
      payload = JSON.parse(clean)
    } catch {
      // Bedrock returned prose — wrap it or use a safe fallback
      payload = { body: {}, _raw: clean.slice(0, 300) }
    }
    res.json({ payload })
  } catch (err) {
    console.error('Generate payload error:', err)
    res.status(500).json({ error: err.message })
  }
})

// ── Run endpoint ──────────────────────────────────────────────────
app.post('/ai/run', async (req, res) => {
  const { flow, input } = req.body

  if (!flow || !flow.nodes) {
    return res.status(400).json({ error: 'flow.nodes required' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  try {
    const nodes  = flow.nodes || []
    const edges  = flow.edges || []

    // Build adjacency: source → [{target, condition/label}]
    const nodeMap  = Object.fromEntries(nodes.map(n => [n.id, n]))
    const outEdges = {}
    const inCount  = Object.fromEntries(nodes.map(n => [n.id, 0]))

    for (const e of edges) {
      if (!outEdges[e.source]) outEdges[e.source] = []
      const label = e.label || e.condition || null
      outEdges[e.source].push({ target: e.target, condition: label })
      inCount[e.target] = (inCount[e.target] || 0) + 1
    }

    // Start from nodes with no incoming edges (triggers)
    const entryIds = nodes
      .filter(n => inCount[n.id] === 0 || n.type?.startsWith('trigger.'))
      .map(n => n.id)

    const state    = { input: input || {} }
    const executed = new Set()
    const skipped  = new Set()
    const queue    = [...entryIds]
    const t0Global = Date.now()

    send('flow_start', { nodeCount: nodes.length })

    while (queue.length > 0) {
      const nodeId = queue.shift()
      if (executed.has(nodeId) || skipped.has(nodeId)) continue

      const node = nodeMap[nodeId]
      if (!node) continue

      // Check all predecessors completed (join behavior)
      const preds = edges.filter(e => e.target === nodeId).map(e => e.source)
      const waitingOn = preds.filter(p => !executed.has(p) && !skipped.has(p))
      if (waitingOn.length > 0) {
        // Re-queue after its predecessors — put at end
        queue.push(nodeId)
        continue
      }

      send('node_start', { nodeId, nodeType: node.type })
      const t0 = Date.now()

      try {
        const output = await executeNode(node, state)
        state[nodeId] = { output }
        executed.add(nodeId)
        send('node_done', { nodeId, output, duration: Date.now() - t0 })

        // Determine successors
        const nexts = outEdges[nodeId] || []

        if (node.type === 'flow.router') {
          const matched = output.matched_target
          for (const edge of nexts) {
            if (matched) {
              if (edge.target === matched) {
                queue.push(edge.target)
              } else {
                skipped.add(edge.target)
                send('node_skip', { nodeId: edge.target, reason: 'router branch not taken' })
              }
            } else {
              // No match → follow unlabeled edges (default path)
              if (!edge.condition) queue.push(edge.target)
              else {
                skipped.add(edge.target)
                send('node_skip', { nodeId: edge.target, reason: 'router branch not taken' })
              }
            }
          }
        } else {
          for (const edge of nexts) queue.push(edge.target)
        }
      } catch (err) {
        executed.add(nodeId)
        send('node_error', { nodeId, error: err.message })
        // Still follow edges so the rest of the graph can run if possible
        for (const edge of (outEdges[nodeId] || [])) queue.push(edge.target)
      }
    }

    send('flow_done', { duration: Date.now() - t0Global, state })
  } catch (err) {
    console.error('Run error:', err)
    send('flow_error', { error: err.message })
  } finally {
    res.end()
  }
})

// ── Run via AWS AgentCore Runtime ─────────────────────────────────
app.post('/ai/run-server', async (req, res) => {
  const { flow, input } = req.body

  if (!flow || !flow.nodes) {
    return res.status(400).json({ error: 'flow.nodes required' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const t0Global = Date.now()

  try {
    // Re-read deploy info each request so hot-deployed ARNs are picked up
    const info = loadDeployInfo()
    const runtimeArn = info.runtime_arn

    if (!runtimeArn) {
      send('flow_error', {
        error: 'No AgentCore Runtime ARN found. Run deploy_agentcore.py first, then restart the server.'
      })
      return
    }

    send('flow_start', { nodeCount: flow.nodes.length })

    // Build the payload — inline flow JSON so no file lookup is needed on the runtime
    const payload = {
      flow_json:  flow,
      input:      input || {},
      mock:       false,
      session_id: randomUUID()   // must be >= 33 chars; UUID is 36
    }

    const client = new BedrockAgentCoreClient({ region: info.region || AWS_REGION })

    const command = new InvokeAgentRuntimeCommand({
      agentRuntimeArn:  runtimeArn,
      runtimeSessionId: payload.session_id,
      payload:          Buffer.from(JSON.stringify(payload)),
      contentType:      'application/json',
      accept:           'application/json',
    })

    let response
    try {
      response = await client.send(command)
    } catch (awsErr) {
      send('flow_error', {
        error: `AgentCore Runtime error: ${awsErr.message || awsErr.name}\n` +
               `Runtime ARN: ${runtimeArn}\n` +
               `Check that the runtime is READY and your credentials have bedrock-agentcore:InvokeAgentRuntime permission.`
      })
      return
    }

    // response.response has sdkStreamMixin — use transformToString()
    const raw = await response.response.transformToString('utf-8')

    let result
    try {
      result = JSON.parse(raw)
    } catch {
      send('flow_error', { error: `AgentCore returned non-JSON response: ${raw.slice(0, 200)}` })
      return
    }

    if (result.status === 'error') {
      send('flow_error', { error: result.error || 'AgentCore runtime returned an error' })
      return
    }

    const state = result.state || {}

    // Reconstruct per-node SSE events from the final state dict.
    // main.py stores each node's output under state[node_id].
    for (const node of (flow.nodes || [])) {
      const nodeState = state[node.id]
      if (nodeState !== undefined && nodeState !== null) {
        send('node_start', { nodeId: node.id, nodeType: node.type })
        const output = (typeof nodeState === 'object') ? nodeState : { value: nodeState }
        send('node_done', { nodeId: node.id, output, duration: 0 })
      } else {
        send('node_skip', { nodeId: node.id, reason: 'not in final state' })
      }
    }

    const duration = Date.now() - t0Global
    send('flow_done', { duration, state })

    // ── Record invocation for observability ───────────────────────
    const nodesExecuted = (flow.nodes || []).filter(n => state[n.id] != null).length
    recordInvocation({
      flow_id:        flow.agent_id || 'unknown',
      flow_name:      flow.name     || flow.agent_id || 'unknown',
      session_id:     payload.session_id,
      status:         'success',
      duration_ms:    duration,
      node_count:     flow.nodes?.length ?? 0,
      nodes_executed: nodesExecuted,
      branch:         result.branch  || null,
      error:          null,
      runtime_arn:    loadDeployInfo().runtime_arn || null,
      source:         'run-server',
    })
  } catch (err) {
    console.error('run-server error:', err)
    send('flow_error', { error: err.message })
  } finally {
    res.end()
  }
})

// ── Invocation recorder (fire-and-forget) ────────────────────────
async function recordInvocation(data) {
  try {
    const c = await col('invocations')
    await c.insertOne({ ...data, invoked_at: new Date().toISOString() })
  } catch (err) {
    console.error('[observability] failed to record invocation:', err.message)
  }
}

// ── Flow Library (DocumentDB) ─────────────────────────────────────
// Collection: agent_builder.flows
// Each document: { flow_id, name, description, nodeCount, edgeCount,
//                  nodeCategories, nodeTypes, json, updatedAt, createdAt }

app.get('/api/library', async (req, res) => {
  try {
    const c     = await col('flows')
    const flows = await c.find({}, { projection: { _id: 0 } })
                         .sort({ updatedAt: -1 })
                         .toArray()
    res.json(flows)
  } catch (err) {
    console.error('[library GET]', err.message)
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/library', async (req, res) => {
  try {
    const record = req.body
    if (!record?.flow_id) return res.status(400).json({ error: 'flow_id required' })

    const c = await col('flows')
    await c.replaceOne(
      { flow_id: record.flow_id },
      { ...record, updatedAt: new Date().toISOString() },
      { upsert: true }
    )
    res.json({ ok: true, flow_id: record.flow_id })
  } catch (err) {
    console.error('[library POST]', err.message)
    res.status(500).json({ error: err.message })
  }
})

app.delete('/api/library/:flow_id', async (req, res) => {
  try {
    const c = await col('flows')
    await c.deleteOne({ flow_id: req.params.flow_id })
    res.json({ ok: true })
  } catch (err) {
    console.error('[library DELETE]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ── Full-pipeline deploy helpers ─────────────────────────────────

function sseSetup(res) {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()
  return (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

function runScript(script, send) {
  return new Promise((resolve, reject) => {
    const proc = spawn('python3', [script], { cwd: SERVER_DIR })
    proc.stdout.on('data', chunk => send('log', { text: chunk.toString() }))
    proc.stderr.on('data', chunk => send('log', { text: chunk.toString() }))
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(`Script exited with code ${code}`)))
    proc.on('error', reject)
  })
}

async function generatePayloadForFlow(flow) {
  const triggerNode = (flow.nodes || []).find(n => n.type?.startsWith('trigger.'))
  const allNodes = (flow.nodes || []).map(n => `- ${n.id} (${n.type}): ${JSON.stringify(n.config || {})}`).join('\n')
  const prompt = `Generate a realistic JSON test payload for this agent flow.\nFlow: ${flow.name || 'Untitled'}\nNodes:\n${allNodes}\nTrigger: ${triggerNode?.id} (${triggerNode?.type})\nReturn ONLY valid JSON.`
  try {
    const command = new ConverseStreamCommand({
      modelId: MODEL_ID,
      system: [{ text: 'Return only valid JSON, no explanation.' }],
      messages: [{ role: 'user', content: [{ text: prompt }] }],
      inferenceConfig: { maxTokens: 512, temperature: 0.7 }
    })
    const response = await bedrock.send(command)
    let text = ''
    for await (const chunk of response.stream) {
      if (chunk.contentBlockDelta?.delta?.text) text += chunk.contentBlockDelta.delta.text
    }
    const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
    return JSON.parse(clean)
  } catch {
    return {}
  }
}

// ── Full deploy: AWS AgentCore (SSE streaming) ────────────────────
// Runs deploy_agentcore.py then registers the flow in DB.
app.post('/ai/deploy/agentcore', async (req, res) => {
  const { flow } = req.body
  if (!flow || !flow.nodes) return res.status(400).json({ error: 'flow required' })

  const send = sseSetup(res)
  send('status', { phase: 'deploying', platform: 'agentcore' })

  try {
    send('log', { text: '[ui] Running deploy_agentcore.py …\n' })
    await runScript('deploy_agentcore.py', send)

    const info    = loadDeployInfo()
    const flowId  = (flow.agent_id || `flow_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
    const doc     = {
      flow_id:     flowId,
      flow_json:   flow,
      runtime_arn: info.runtime_arn,
      region:      info.region || AWS_REGION,
      flow_name:   flow.name || flowId,
      deployed_at: new Date().toISOString(),
      platform:    'agentcore',
    }
    try {
      const c = await col('deployed_flows')
      await c.replaceOne({ flow_id: flowId }, doc, { upsert: true })
    } catch (dbErr) {
      send('log', { text: `[ui] DB write warning: ${dbErr.message}\n` })
    }

    const endpointPath = `/api/invoke/${flowId}`
    const payload      = await generatePayloadForFlow(flow)
    send('done', {
      flow_id:      flowId,
      endpoint_url: endpointPath,
      runtime_arn:  info.runtime_arn,
      platform:     'agentcore',
      sample_payload: payload,
      curl: `curl -X POST http://localhost:3001${endpointPath} \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify({ payload })}'`,
    })
  } catch (err) {
    send('error', { message: err.message })
  } finally {
    res.end()
  }
})

// ── Full deploy: Google Agent Engine (SSE streaming) ──────────────
// Runs deploy_agent_engine.py then registers the flow in DB.
app.post('/ai/deploy/agentengine', async (req, res) => {
  const { flow } = req.body
  if (!flow || !flow.nodes) return res.status(400).json({ error: 'flow required' })

  const send = sseSetup(res)
  send('status', { phase: 'deploying', platform: 'agentengine' })

  try {
    send('log', { text: '[ui] Running deploy_agent_engine.py …\n' })
    await runScript('deploy_agent_engine.py', send)

    const info    = loadGoogleDeployInfo()
    const flowId  = (flow.agent_id || `flow_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
    const doc     = {
      flow_id:       flowId,
      flow_json:     flow,
      resource_name: info.resource_name,
      location:      info.location || 'us-central1',
      project:       info.project  || null,
      flow_name:     flow.name || flowId,
      deployed_at:   new Date().toISOString(),
      platform:      'google',
    }
    try {
      const c = await col('deployed_flows')
      await c.replaceOne({ flow_id: flowId }, doc, { upsert: true })
    } catch (dbErr) {
      send('log', { text: `[ui] DB write warning: ${dbErr.message}\n` })
    }

    const endpointPath = `/api/invoke/${flowId}`
    const payload      = await generatePayloadForFlow(flow)
    send('done', {
      flow_id:       flowId,
      endpoint_url:  endpointPath,
      resource_name: info.resource_name,
      platform:      'google',
      sample_payload: payload,
      curl: `curl -X POST http://localhost:3001${endpointPath} \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify({ payload })}'`,
    })
  } catch (err) {
    send('error', { message: err.message })
  } finally {
    res.end()
  }
})

// ── Deployed-flow registry (DocumentDB) ──────────────────────────
// Collection: agent_builder.deployed_flows

app.post('/ai/deploy', async (req, res) => {
  const { flow } = req.body
  if (!flow || !flow.nodes) return res.status(400).json({ error: 'flow required' })

  const info = loadDeployInfo()
  if (!info.runtime_arn) {
    return res.status(503).json({
      error: 'AgentCore Runtime not deployed yet. Run deploy_agentcore.py first.'
    })
  }

  const flowId = (flow.agent_id || `flow_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
  const doc    = {
    flow_id:     flowId,
    flow_json:   flow,
    runtime_arn: info.runtime_arn,
    region:      info.region || AWS_REGION,
    flow_name:   flow.name || flowId,
    deployed_at: new Date().toISOString(),
  }

  try {
    const c = await col('deployed_flows')
    await c.replaceOne({ flow_id: flowId }, doc, { upsert: true })
  } catch (err) {
    console.error('[deploy] DB write failed:', err.message)
    // non-fatal — still return the endpoint
  }

  const endpointPath = `/api/invoke/${flowId}`
  res.json({
    flow_id:      flowId,
    endpoint_url: endpointPath,
    runtime_arn:  info.runtime_arn,
    curl: `curl -X POST http://localhost:3001${endpointPath} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"payload": {}}'`,
  })
})

// ── Google Agent Engine: deploy (register flow) ───────────────────
app.post('/ai/deploy/google', async (req, res) => {
  const { flow } = req.body
  if (!flow || !flow.nodes) return res.status(400).json({ error: 'flow required' })

  const info = loadGoogleDeployInfo()
  if (!info.resource_name) {
    return res.status(503).json({
      error: 'Google Agent Engine not deployed yet. Run deploy_agent_engine.py first.'
    })
  }

  const flowId  = (flow.agent_id || `flow_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
  const doc     = {
    flow_id:       flowId,
    flow_json:     flow,
    resource_name: info.resource_name,
    location:      info.location || 'us-central1',
    project:       info.project  || null,
    flow_name:     flow.name || flowId,
    deployed_at:   new Date().toISOString(),
    platform:      'google',
  }

  try {
    const c = await col('deployed_flows')
    await c.replaceOne({ flow_id: flowId }, doc, { upsert: true })
  } catch (err) {
    console.error('[deploy/google] DB write failed:', err.message)
  }

  const endpointPath = `/api/invoke/${flowId}`
  res.json({
    flow_id:       flowId,
    endpoint_url:  endpointPath,
    resource_name: info.resource_name,
    platform:      'google',
    curl: `curl -X POST http://localhost:3001${endpointPath} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"payload": {}}'`,
  })
})

// ── Google Agent Engine: run (SSE, live execution) ────────────────
app.post('/ai/run-google', async (req, res) => {
  const { flow, input } = req.body

  if (!flow || !flow.nodes) {
    return res.status(400).json({ error: 'flow.nodes required' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const t0Global = Date.now()

  try {
    const info = loadGoogleDeployInfo()
    if (!info.resource_name) {
      send('flow_error', {
        error: 'No Google Agent Engine resource found. Run deploy_agent_engine.py first.'
      })
      return
    }

    const sessionId = randomUUID()
    send('flow_start', { nodeCount: flow.nodes.length })

    const payload = {
      flow_json:  flow,
      input:      input || {},
      mock:       false,
      session_id: sessionId,
    }

    let result
    try {
      result = await invokeGoogleAgentEngine(
        info.resource_name,
        info.location || 'us-central1',
        payload,
      )
    } catch (googleErr) {
      send('flow_error', { error: `Google Agent Engine error: ${googleErr.message}` })
      return
    }

    if (result.status === 'error') {
      send('flow_error', { error: result.error || 'Google Agent Engine returned an error' })
      return
    }

    const state = result.state || {}
    for (const node of (flow.nodes || [])) {
      const nodeState = state[node.id]
      if (nodeState !== undefined && nodeState !== null) {
        send('node_start', { nodeId: node.id, nodeType: node.type })
        const output = typeof nodeState === 'object' ? nodeState : { value: nodeState }
        send('node_done', { nodeId: node.id, output, duration: 0 })
      } else {
        send('node_skip', { nodeId: node.id, reason: 'not in final state' })
      }
    }

    const duration = Date.now() - t0Global
    send('flow_done', { duration, state })

    const nodesExecuted = (flow.nodes || []).filter(n => state[n.id] != null).length
    recordInvocation({
      flow_id:        flow.agent_id || 'unknown',
      flow_name:      flow.name     || flow.agent_id || 'unknown',
      session_id:     sessionId,
      status:         'success',
      duration_ms:    duration,
      node_count:     flow.nodes?.length ?? 0,
      nodes_executed: nodesExecuted,
      branch:         result.branch || null,
      error:          null,
      runtime_arn:    null,
      source:         'run-google',
    })
  } catch (err) {
    console.error('run-google error:', err)
    send('flow_error', { error: err.message })
  } finally {
    res.end()
  }
})

// ── Public invoke endpoint ────────────────────────────────────────
app.post('/api/invoke/:flow_id', async (req, res) => {
  const { flow_id } = req.params
  const inputPayload = req.body?.payload ?? req.body ?? {}

  let entry
  try {
    const c = await col('deployed_flows')
    entry   = await c.findOne({ flow_id }, { projection: { _id: 0 } })
  } catch (err) {
    return res.status(500).json({ error: `DB error: ${err.message}` })
  }

  if (!entry) {
    return res.status(404).json({
      error: `Flow '${flow_id}' not found. Deploy it from the builder first.`
    })
  }

  const sessionId      = randomUUID()
  const runtimePayload = {
    flow_json:  entry.flow_json,
    input:      inputPayload,
    mock:       false,
    session_id: sessionId,
  }

  const t0 = Date.now()
  try {
    let result

    if (entry.platform === 'google') {
      // ── Google Agent Engine invocation ──────────────────────────
      result = await invokeGoogleAgentEngine(
        entry.resource_name,
        entry.location || 'us-central1',
        runtimePayload,
      )
    } else {
      // ── AWS AgentCore invocation (default) ──────────────────────
      const client  = new BedrockAgentCoreClient({ region: entry.region || AWS_REGION })
      const command = new InvokeAgentRuntimeCommand({
        agentRuntimeArn:  entry.runtime_arn,
        runtimeSessionId: sessionId,
        payload:          Buffer.from(JSON.stringify(runtimePayload)),
        contentType:      'application/json',
        accept:           'application/json',
      })
      const response = await client.send(command)
      const raw      = await response.response.transformToString('utf-8')
      result         = JSON.parse(raw)
    }

    const duration      = Date.now() - t0
    const nodeCount     = entry.flow_json?.nodes?.length ?? 0
    const nodesExecuted = result.state ? Object.keys(result.state).length : 0

    recordInvocation({
      flow_id,
      flow_name:      entry.flow_name,
      session_id:     sessionId,
      status:         result.status === 'error' ? 'error' : 'success',
      duration_ms:    duration,
      node_count:     nodeCount,
      nodes_executed: nodesExecuted,
      branch:         result.branch  || null,
      error:          result.error   || null,
      runtime_arn:    entry.runtime_arn || entry.resource_name || null,
      source:         'api',
    })

    res.json({
      flow_id,
      flow_name:   entry.flow_name,
      session_id:  sessionId,
      platform:    entry.platform || 'agentcore',
      status:      result.status,
      branch:      result.branch,
      state:       result.state,
      error:       result.error,
      duration_ms: duration,
    })
  } catch (err) {
    const duration = Date.now() - t0
    recordInvocation({
      flow_id,
      flow_name:      entry.flow_name,
      session_id:     sessionId,
      status:         'error',
      duration_ms:    duration,
      node_count:     entry.flow_json?.nodes?.length ?? 0,
      nodes_executed: 0,
      branch:         null,
      error:          err.message,
      runtime_arn:    entry.runtime_arn || entry.resource_name || null,
      source:         'api',
    })
    console.error(`[invoke/${flow_id}]`, err.message)
    res.status(500).json({ error: err.message })
  }
})

// ── List deployed flows ───────────────────────────────────────────
app.get('/api/flows', async (req, res) => {
  try {
    const c     = await col('deployed_flows')
    const flows = await c.find({}, { projection: { _id: 0 } })
                         .sort({ deployed_at: -1 })
                         .toArray()
    res.json(flows.map(e => ({
      flow_id:      e.flow_id,
      flow_name:    e.flow_name,
      deployed_at:  e.deployed_at,
      endpoint_url: `/api/invoke/${e.flow_id}`,
      flow_json:    e.flow_json,
    })))
  } catch (err) {
    console.error('[flows GET]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ── Observability endpoint ────────────────────────────────────────
app.get('/api/observability', async (req, res) => {
  try {
    // ── Local MongoDB tracking ──────────────────────────────────
    const c   = await col('invocations')
    const all = await c.find({}, { projection: { _id: 0 } })
                       .sort({ invoked_at: -1 })
                       .toArray()

    // Runtime info (from deploy output file)
    const info       = loadDeployInfo()
    const runtimeArn = info.runtime_arn || null
    const runtimeId  = runtimeArn?.split('/').pop() || null

    // Aggregate per-flow stats (local)
    const byFlow = {}
    for (const inv of all) {
      if (!byFlow[inv.flow_id]) {
        byFlow[inv.flow_id] = {
          flow_id:        inv.flow_id,
          flow_name:      inv.flow_name,
          total:          0,
          success:        0,
          error:          0,
          total_duration: 0,
          last_invoked:   null,
        }
      }
      const f = byFlow[inv.flow_id]
      f.total++
      if (inv.status === 'success') f.success++
      else f.error++
      f.total_duration += inv.duration_ms || 0
      if (!f.last_invoked || inv.invoked_at > f.last_invoked) f.last_invoked = inv.invoked_at
    }
    const flowStats = Object.values(byFlow).map(f => ({
      ...f,
      avg_duration_ms: f.total > 0 ? Math.round(f.total_duration / f.total) : 0,
      success_rate:    f.total > 0 ? Math.round((f.success / f.total) * 100) : null,
    })).sort((a, b) => (b.last_invoked || '').localeCompare(a.last_invoked || ''))

    const totalInvocations = all.length
    const totalSuccess     = all.filter(i => i.status === 'success').length
    const totalErrors      = all.filter(i => i.status === 'error').length
    const avgDuration      = totalInvocations > 0
      ? Math.round(all.reduce((s, i) => s + (i.duration_ms || 0), 0) / totalInvocations)
      : 0
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
    const todayInvocations = all.filter(i => new Date(i.invoked_at) >= todayStart).length

    // ── CloudWatch metrics (AgentCore Runtime) ─────────────────
    // Run discovery first so all parallel calls share the cached namespace
    await discoverCWContext(runtimeId, runtimeArn)

    const cwArgs = { runtimeId, runtimeArn }
    const [
      cwInvocations,
      cwThrottles,
      cwSystemErrors,
      cwUserErrors,
      cwLatency,
      cwSessionCount,
      cwCPU,
      cwMemory,
      cwInvocationsTs,
      cwLogs,
    ] = await Promise.all([
      fetchCWMetric({ metricName: 'Invocations',         stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'Throttles',           stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'SystemErrors',        stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'UserErrors',          stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'Latency',             stat: 'Average', ...cwArgs }),
      fetchCWMetric({ metricName: 'SessionCount',        stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'CPUUsed-vCPUHours',  stat: 'Sum',     ...cwArgs }),
      fetchCWMetric({ metricName: 'MemoryUsed-GBHours', stat: 'Sum',     ...cwArgs }),
      fetchCWMetricTimeseries({ metricName: 'Invocations', stat: 'Sum', hours: 24, points: 24, ...cwArgs }),
      fetchCWLogs({ runtimeId, runtimeArn, limit: 50 }),
    ])

    // Compute rates if raw counts are available
    const cwErrorRate   = (cwInvocations && (cwSystemErrors != null || cwUserErrors != null))
      ? Math.round(((cwSystemErrors ?? 0) + (cwUserErrors ?? 0)) / cwInvocations * 100)
      : null
    const cwThrottleRate = (cwInvocations && cwThrottles != null)
      ? Math.round(cwThrottles / cwInvocations * 100)
      : null

    res.json({
      runtime: {
        arn:    info.runtime_arn || null,
        region: info.region      || null,
        status: info.runtime_arn ? 'deployed' : 'not_deployed',
      },
      summary: {
        total_invocations:  totalInvocations,
        today_invocations:  todayInvocations,
        total_success:      totalSuccess,
        total_errors:       totalErrors,
        success_rate:       totalInvocations > 0 ? Math.round((totalSuccess / totalInvocations) * 100) : null,
        avg_duration_ms:    avgDuration,
        active_flows:       Object.keys(byFlow).length,
      },
      flow_stats:  flowStats,
      recent:      all.slice(0, 20),
      // CloudWatch data — null values mean metric was unavailable/no data
      cloudwatch: {
        available:          cwInvocations !== null || cwSessionCount !== null,
        period_hours:       24,
        namespace:          _cwCache?.namespace || null,
        invocations:        cwInvocations,
        throttles:          cwThrottles,
        throttle_rate:      cwThrottleRate,
        system_errors:      cwSystemErrors,
        user_errors:        cwUserErrors,
        error_rate:         cwErrorRate,
        avg_latency_ms:     cwLatency != null ? Math.round(cwLatency) : null,
        session_count:      cwSessionCount,
        cpu_vcpu_hours:     cwCPU   != null ? +cwCPU.toFixed(4)   : null,
        memory_gb_hours:    cwMemory != null ? +cwMemory.toFixed(4) : null,
        invocations_ts:     cwInvocationsTs,
        logs:               cwLogs,
      },
    })
  } catch (err) {
    console.error('[observability]', err.message)
    res.status(500).json({ error: err.message })
  }
})

const PORT = process.env.AI_PORT || 3001
app.listen(PORT, () => console.log(`AI server on :${PORT}  model: ${MODEL_ID}`))
