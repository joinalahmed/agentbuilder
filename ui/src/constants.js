// Node type catalog — maps category → node types
export const NODE_CATALOG = {
  trigger: {
    label: 'Triggers',
    color: '#10b981',
    nodes: [
      { type: 'trigger.http',      label: 'HTTP Trigger',  icon: '⚡', description: 'Entry point — receives HTTP payload' },
      { type: 'trigger.schedule',  label: 'Schedule',      icon: '⏰', description: 'Run on a cron schedule' },
      { type: 'trigger.event',     label: 'Event',         icon: '📡', description: 'Listen for an event from a bus or queue' },
      { type: 'trigger.webhook',   label: 'Webhook',       icon: '🪝', description: 'Receive inbound webhook from external service' },
    ]
  },
  llm: {
    label: 'LLM',
    color: '#8b5cf6',
    nodes: [
      { type: 'llm.bedrock',       label: 'Bedrock',       icon: '🤖', description: 'AWS Bedrock LLM call' },
      { type: 'llm.anthropic',     label: 'Claude',        icon: '✦',  description: 'Anthropic Claude via API' },
      { type: 'llm.openai',        label: 'OpenAI',        icon: '✨', description: 'OpenAI API call' },
      { type: 'llm.gemini',        label: 'Gemini',        icon: '💠', description: 'Google Gemini via Vertex AI' },
      { type: 'llm.groq',          label: 'Groq',          icon: '⚡', description: 'Groq fast-inference API' },
      { type: 'llm.ollama',        label: 'Ollama',        icon: '🦙', description: 'Local Ollama model' },
    ]
  },
  data: {
    label: 'Data',
    color: '#3b82f6',
    nodes: [
      { type: 'data.rest_api',     label: 'REST API',      icon: '🌐', description: 'HTTP service call' },
      { type: 'data.graphql',      label: 'GraphQL',       icon: '◈',  description: 'GraphQL query or mutation' },
      { type: 'data.db_write',     label: 'DB Write',      icon: '💾', description: 'Write record to database' },
      { type: 'data.db_read',      label: 'DB Read',       icon: '📊', description: 'Read from database' },
      { type: 'data.s3_read',      label: 'S3 Read',       icon: '☁️', description: 'Read file from S3' },
      { type: 'data.s3_write',     label: 'S3 Write',      icon: '⬆️', description: 'Write file to S3' },
      { type: 'data.kafka_publish',label: 'Kafka Publish', icon: '📨', description: 'Publish message to Kafka topic' },
      { type: 'data.redis_get',    label: 'Redis Get',     icon: '🔴', description: 'Read key from Redis' },
      { type: 'data.redis_set',    label: 'Redis Set',     icon: '🔴', description: 'Write key to Redis' },
    ]
  },
  flow: {
    label: 'Flow Control',
    color: '#ef4444',
    nodes: [
      { type: 'flow.router',       label: 'Router',        icon: '🔀', description: 'Conditional branching' },
      { type: 'flow.parallel',     label: 'Parallel',      icon: '⫶',  description: 'Fork into parallel branches' },
      { type: 'flow.merge',        label: 'Merge',         icon: '⇒',  description: 'Join parallel branches' },
      { type: 'flow.transform',    label: 'Transform',     icon: '⚙',  description: 'Map / reshape state data' },
      { type: 'flow.human_in_loop',label: 'Human Review',  icon: '👤', description: 'Pause for human input' },
      { type: 'flow.loop',         label: 'Loop',          icon: '🔄', description: 'Iterate with back-edge' },
      { type: 'flow.delay',        label: 'Delay',         icon: '⏳', description: 'Wait a fixed duration' },
      { type: 'flow.sub_agent',    label: 'Sub-Agent',     icon: '🔗', description: 'Invoke another agent' },
    ]
  },
  doc: {
    label: 'Documents',
    color: '#f59e0b',
    nodes: [
      { type: 'doc.pdf_parser',    label: 'PDF Parser',    icon: '📄', description: 'Extract fields from PDFs' },
      { type: 'doc.ocr',           label: 'OCR',           icon: '🔍', description: 'Extract text via OCR' },
      { type: 'doc.text_extract',  label: 'Text Extract',  icon: '📃', description: 'Extract plain text from any document' },
      { type: 'doc.chunker',       label: 'Chunker',       icon: '✂️', description: 'Split text into overlapping chunks' },
      { type: 'doc.classifier',    label: 'Classifier',    icon: '🏷️', description: 'Classify document type or category' },
      { type: 'doc.form_parser',   label: 'Form Parser',   icon: '📋', description: 'Extract structured fields from forms' },
    ]
  },
  code: {
    label: 'Code',
    color: '#06b6d4',
    nodes: [
      { type: 'code.python',       label: 'Python',        icon: '🐍', description: 'Execute a Python snippet' },
      { type: 'code.javascript',   label: 'JavaScript',    icon: '𝙹𝚂', description: 'Execute a JavaScript snippet' },
      { type: 'code.bash',         label: 'Bash',          icon: '$_', description: 'Run a shell command' },
      { type: 'code.jinja',        label: 'Jinja',         icon: '{}', description: 'Render a Jinja2 template' },
    ]
  },
  mcp: {
    label: 'Integrations',
    color: '#ec4899',
    nodes: [
      { type: 'mcp.slack',         label: 'Slack',         icon: '💬', description: 'Post Slack messages' },
      { type: 'mcp.teams',         label: 'Teams',         icon: '🟦', description: 'Microsoft Teams message' },
      { type: 'mcp.email',         label: 'Email',         icon: '📧', description: 'Send email via SMTP / SES' },
      { type: 'mcp.notion',        label: 'Notion',        icon: '📝', description: 'Read/write Notion pages' },
      { type: 'mcp.confluence',    label: 'Confluence',    icon: '🌊', description: 'Confluence page operations' },
      { type: 'mcp.github',        label: 'GitHub',        icon: '🐙', description: 'GitHub operations' },
      { type: 'mcp.jira',          label: 'Jira',          icon: '🎯', description: 'Create / update Jira issues' },
      { type: 'mcp.salesforce',    label: 'Salesforce',    icon: '☁',  description: 'Salesforce CRM operations' },
      { type: 'mcp.pagerduty',     label: 'PagerDuty',     icon: '🚨', description: 'Create / resolve PagerDuty incidents' },
      { type: 'mcp.sheets',        label: 'Google Sheets', icon: '📊', description: 'Read/write Google Sheets' },
    ]
  },
  memory: {
    label: 'Memory',
    color: '#f97316',
    nodes: [
      { type: 'memory.vector_write', label: 'Vector Write', icon: '🧠', description: 'Write to vector store' },
      { type: 'memory.vector_read',  label: 'Vector Read',  icon: '🔎', description: 'Semantic similarity search' },
      { type: 'memory.cache_get',    label: 'Cache Get',    icon: '⚡', description: 'Read from in-memory cache' },
      { type: 'memory.cache_set',    label: 'Cache Set',    icon: '📌', description: 'Write to in-memory cache' },
      { type: 'memory.kg_write',     label: 'KG Write',     icon: '🕸',  description: 'Write to knowledge graph' },
      { type: 'memory.kg_read',      label: 'KG Read',      icon: '🔗', description: 'Query knowledge graph' },
      { type: 'memory.summarize',    label: 'Summarize',    icon: '📑', description: 'Summarize and store context' },
    ]
  }
}

// Flat lookup: nodeType → { label, icon, color, description, categoryLabel }
export const NODE_TYPE_META = Object.entries(NODE_CATALOG).reduce((acc, [, cat]) => {
  cat.nodes.forEach(n => {
    acc[n.type] = { ...n, color: cat.color, categoryLabel: cat.label }
  })
  return acc
}, {})

// Config field definitions per node type
export const CONFIG_FIELDS = {
  // ── Triggers ──────────────────────────────────────────────────────
  'trigger.http': [],

  'trigger.schedule': [
    { key: 'cron', type: 'text', label: 'Cron expression', placeholder: '0 9 * * 1-5' }
  ],

  'trigger.event': [
    { key: 'source', type: 'text', label: 'Event source', placeholder: 'my-event-bus' },
    { key: 'event_type', type: 'text', label: 'Event type', placeholder: 'claim.created' }
  ],

  'trigger.webhook': [
    { key: 'secret', type: 'text', label: 'Webhook secret', placeholder: 'whsec_...' }
  ],

  // ── LLM ──────────────────────────────────────────────────────────
  'llm.bedrock': [
    { key: 'model_id', type: 'text', label: 'Model ID', placeholder: 'apac.anthropic.claude-3-haiku-20240307-v1:0' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' }
  ],

  'llm.anthropic': [
    { key: 'model', type: 'text', label: 'Model', placeholder: 'claude-opus-4-6' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' },
    { key: 'thinking', type: 'text', label: 'Thinking mode', placeholder: 'adaptive' }
  ],

  'llm.openai': [
    { key: 'model', type: 'text', label: 'Model', placeholder: 'gpt-4o' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' }
  ],

  'llm.gemini': [
    { key: 'model', type: 'text', label: 'Model', placeholder: 'gemini-2.0-flash' },
    { key: 'project', type: 'text', label: 'GCP project', placeholder: 'my-project' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' }
  ],

  'llm.groq': [
    { key: 'model', type: 'text', label: 'Model', placeholder: 'llama-3.3-70b-versatile' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' }
  ],

  'llm.ollama': [
    { key: 'model', type: 'text', label: 'Model', placeholder: 'llama3.2' },
    { key: 'base_url', type: 'text', label: 'Base URL', placeholder: 'http://localhost:11434' },
    { key: 'prompt_template', type: 'text', label: 'Prompt template key', placeholder: 'tmpl_my_template' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'output_schema', type: 'json', label: 'Output schema' }
  ],

  // ── Data ─────────────────────────────────────────────────────────
  'data.rest_api': [
    { key: 'service', type: 'text', label: 'Service name', placeholder: 'my_api' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'data.graphql': [
    { key: 'endpoint', type: 'text', label: 'GraphQL endpoint', placeholder: 'https://api.example.com/graphql' },
    { key: 'query', type: 'json', label: 'Query / mutation' },
    { key: 'input_map', type: 'kvmap', label: 'Variables map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'data.db_write': [
    { key: 'table', type: 'text', label: 'Table name', placeholder: 'my_table' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  'data.db_read': [
    { key: 'table', type: 'text', label: 'Table name', placeholder: 'my_table' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'data.s3_read': [
    { key: 'bucket', type: 'text', label: 'S3 bucket', placeholder: 'my-bucket' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'data.s3_write': [
    { key: 'bucket', type: 'text', label: 'S3 bucket', placeholder: 'my-bucket' },
    { key: 'key_template', type: 'text', label: 'Object key template', placeholder: 'output/{{state.input.id}}.json' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  'data.kafka_publish': [
    { key: 'topic', type: 'text', label: 'Topic', placeholder: 'my-topic' },
    { key: 'brokers', type: 'text', label: 'Brokers', placeholder: 'localhost:9092' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  'data.redis_get': [
    { key: 'key_template', type: 'text', label: 'Key template', placeholder: 'session:{{state.input.id}}' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'data.redis_set': [
    { key: 'key_template', type: 'text', label: 'Key template', placeholder: 'session:{{state.input.id}}' },
    { key: 'ttl', type: 'number', label: 'TTL (seconds)' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  // ── Flow Control ─────────────────────────────────────────────────
  'flow.router': [
    { key: 'branch_on', type: 'text', label: 'Branch on', placeholder: '{{state.n5.output.status}}' },
    { key: 'conditions', type: 'conditions', label: 'Conditions (if → goto)' },
    { key: 'default_goto', type: 'text', label: 'Default goto', placeholder: 'node_id_fallback' }
  ],

  'flow.parallel': [
    { key: 'branches', type: 'tags', label: 'Branch node IDs', placeholder: 'n2_llm n3_api' }
  ],

  'flow.merge': [
    { key: 'strategy', type: 'text', label: 'Merge strategy', placeholder: 'all | first' }
  ],

  'flow.transform': [
    { key: 'mapping', type: 'json', label: 'Output mapping (jq-style)' }
  ],

  'flow.human_in_loop': [
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_decision', type: 'json', label: 'Mock decision' }
  ],

  'flow.loop': [
    { key: 'max_iterations', type: 'number', label: 'Max iterations' },
    { key: 'break_on', type: 'text', label: 'Break condition', placeholder: '{{state.n3.output.done}} == true' }
  ],

  'flow.delay': [
    { key: 'seconds', type: 'number', label: 'Delay (seconds)' }
  ],

  'flow.sub_agent': [
    { key: 'agent_id', type: 'text', label: 'Agent ID', placeholder: 'ag_other_001' }
  ],

  // ── Documents ────────────────────────────────────────────────────
  'doc.pdf_parser': [
    { key: 'input_map.files', type: 'text', label: 'Files input', placeholder: '{{state.input.docs}}' },
    { key: 'extract', type: 'tags', label: 'Fields to extract', placeholder: 'e.g. cpt_codes, total_amount' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'doc.ocr': [
    { key: 'input_map.files', type: 'text', label: 'Files input', placeholder: '{{state.input.docs}}' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'doc.text_extract': [
    { key: 'input_map.file', type: 'text', label: 'File input', placeholder: '{{state.input.file}}' },
    { key: 'format', type: 'text', label: 'Format hint', placeholder: 'pdf | docx | html | txt' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'doc.chunker': [
    { key: 'input_map.text', type: 'text', label: 'Text input', placeholder: '{{state.n1.output.text}}' },
    { key: 'chunk_size', type: 'number', label: 'Chunk size (chars)' },
    { key: 'overlap', type: 'number', label: 'Overlap (chars)' }
  ],

  'doc.classifier': [
    { key: 'input_map.text', type: 'text', label: 'Text input', placeholder: '{{state.n1.output.text}}' },
    { key: 'labels', type: 'tags', label: 'Candidate labels', placeholder: 'invoice receipt contract' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'doc.form_parser': [
    { key: 'input_map.file', type: 'text', label: 'File input', placeholder: '{{state.input.file}}' },
    { key: 'extract', type: 'tags', label: 'Fields to extract' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  // ── Code ─────────────────────────────────────────────────────────
  'code.python': [
    { key: 'code', type: 'json', label: 'Python code' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'code.javascript': [
    { key: 'code', type: 'json', label: 'JavaScript code' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'code.bash': [
    { key: 'script', type: 'json', label: 'Bash script' },
    { key: 'input_map', type: 'kvmap', label: 'Env vars map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'code.jinja': [
    { key: 'template', type: 'json', label: 'Jinja2 template' },
    { key: 'input_map', type: 'kvmap', label: 'Variables map' }
  ],

  // ── Integrations ─────────────────────────────────────────────────
  'mcp.slack': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'post_message' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.teams': [
    { key: 'channel', type: 'text', label: 'Channel / chat ID', placeholder: '19:xxxx@thread.tacv2' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.email': [
    { key: 'to', type: 'text', label: 'To', placeholder: '{{state.input.email}}' },
    { key: 'subject', type: 'text', label: 'Subject', placeholder: 'Claim {{state.input.claim_id}} update' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.notion': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'create_page' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.confluence': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'create_page' },
    { key: 'space_key', type: 'text', label: 'Space key', placeholder: 'TEAM' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.github': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'create_issue' },
    { key: 'repo', type: 'text', label: 'Repo', placeholder: 'owner/repo' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.jira': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'create_issue' },
    { key: 'project', type: 'text', label: 'Project key', placeholder: 'PROJ' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.salesforce': [
    { key: 'object', type: 'text', label: 'SF Object', placeholder: 'Case' },
    { key: 'action', type: 'text', label: 'Action', placeholder: 'create | update | query' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.pagerduty': [
    { key: 'tool', type: 'text', label: 'Tool', placeholder: 'create_incident' },
    { key: 'service_id', type: 'text', label: 'Service ID', placeholder: 'PXXXXXX' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'mcp.sheets': [
    { key: 'spreadsheet_id', type: 'text', label: 'Spreadsheet ID' },
    { key: 'range', type: 'text', label: 'Range', placeholder: 'Sheet1!A1:Z100' },
    { key: 'action', type: 'text', label: 'Action', placeholder: 'read | append | update' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  // ── Memory ───────────────────────────────────────────────────────
  'memory.vector_write': [
    { key: 'collection', type: 'text', label: 'Collection', placeholder: 'my_collection' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'memory.vector_read': [
    { key: 'collection', type: 'text', label: 'Collection', placeholder: 'my_collection' },
    { key: 'top_k', type: 'number', label: 'Top K results' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'memory.cache_get': [
    { key: 'key_template', type: 'text', label: 'Key template', placeholder: 'ctx:{{state.input.id}}' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'memory.cache_set': [
    { key: 'key_template', type: 'text', label: 'Key template', placeholder: 'ctx:{{state.input.id}}' },
    { key: 'ttl', type: 'number', label: 'TTL (seconds)' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  'memory.kg_write': [
    { key: 'graph', type: 'text', label: 'Graph name', placeholder: 'my_graph' },
    { key: 'input_map', type: 'kvmap', label: 'Input map' }
  ],

  'memory.kg_read': [
    { key: 'graph', type: 'text', label: 'Graph name', placeholder: 'my_graph' },
    { key: 'query', type: 'text', label: 'Query', placeholder: 'MATCH (n) RETURN n LIMIT 10' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ],

  'memory.summarize': [
    { key: 'input_map.text', type: 'text', label: 'Text input', placeholder: '{{state.n1.output.text}}' },
    { key: 'store_key', type: 'text', label: 'Store under key', placeholder: 'summary_{{state.input.id}}' },
    { key: 'mock_response', type: 'json', label: 'Mock response' }
  ]
}

export const EMPTY_AGENT = {
  agent_id: 'ag_placeholder',
  name: 'My Agent',
  description: '',
  nodes: [],
  edges: [],
  prompt_templates: {},
  test_scenarios: {},
  mock_llm_responses: {}
}
