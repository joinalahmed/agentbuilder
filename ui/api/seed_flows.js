/**
 * seed_flows.js — inserts 10 sample agentic flows into DocumentDB / local MongoDB
 * Usage:  node api/seed_flows.js
 */

import { config as loadEnv } from 'dotenv'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import { col, closeDb } from './db.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
loadEnv({ path: resolve(__dirname, '../../server/.env') })

function ts() { return new Date().toISOString() }

function record(json) {
  return {
    flow_id:        json.agent_id,
    id:             json.agent_id,
    name:           json.name,
    description:    json.description || '',
    nodeCount:      json.nodes.length,
    edgeCount:      json.edges.length,
    nodeCategories: [...new Set(json.nodes.map(n => n.type?.split('.')[0]).filter(Boolean))],
    nodeTypes:      [...new Set(json.nodes.map(n => n.type).filter(Boolean))],
    json,
    updatedAt: ts(),
    createdAt: ts(),
  }
}

const FLOWS = [

  // ── 1. Customer Support Triage ───────────────────────────────────
  record({
    agent_id: 'ag_support_triage',
    name: 'Customer Support Triage',
    description: 'Classifies inbound support tickets by urgency and routes them to Slack (urgent), email (normal), or logs them to the DB (low priority).',
    nodes: [
      { id: 'n1_trigger',   type: 'trigger.http',    config: {} },
      { id: 'n2_classify',  type: 'llm.anthropic',   config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_classify_ticket', input_map: { ticket: '{{state.input.body}}' } } },
      { id: 'n3_router',    type: 'flow.router',     config: { branch_on: '{{state.n2_classify.output.priority}}', conditions: [{ if: 'urgent', goto: 'n4_slack' }, { if: 'normal', goto: 'n5_email' }], default_goto: 'n6_db_log' } },
      { id: 'n4_slack',     type: 'mcp.slack',       config: { tool: 'post_message', input_map: { channel: '#support-urgent', text: '{{state.n2_classify.output.summary}}' } } },
      { id: 'n5_email',     type: 'mcp.email',       config: { to: '{{state.input.email}}', subject: 'Support ticket received', input_map: { body: '{{state.n2_classify.output.summary}}' } } },
      { id: 'n6_db_log',    type: 'data.db_write',   config: { table: 'support_tickets', input_map: { ticket: '{{state.input}}', classification: '{{state.n2_classify.output}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',  to: 'n2_classify' },
      { from: 'n2_classify', to: 'n3_router' },
      { from: 'n3_router',   to: 'n4_slack',   condition: 'urgent' },
      { from: 'n3_router',   to: 'n5_email',   condition: 'normal' },
      { from: 'n3_router',   to: 'n6_db_log',  condition: 'default' },
    ],
    prompt_templates: {
      tmpl_classify_ticket: 'Classify the following support ticket by priority (urgent/normal/low) and return a JSON with fields: priority, summary, category.\n\nTicket: {ticket}'
    }
  }),

  // ── 2. Invoice Processing Pipeline ──────────────────────────────
  record({
    agent_id: 'ag_invoice_pipeline',
    name: 'Invoice Processing Pipeline',
    description: 'Receives invoice PDFs, extracts structured data via OCR + LLM, validates totals, writes to DB, and routes for human approval on large amounts.',
    nodes: [
      { id: 'n1_trigger',    type: 'trigger.http',       config: {} },
      { id: 'n2_ocr',        type: 'doc.ocr',            config: { input_map: { files: '{{state.input.invoice_files}}' } } },
      { id: 'n3_extract',    type: 'llm.bedrock',        config: { model_id: 'apac.anthropic.claude-3-haiku-20240307-v1:0', prompt_template: 'tmpl_extract_invoice', input_map: { text: '{{state.n2_ocr.output.text}}' } } },
      { id: 'n4_db_write',   type: 'data.db_write',      config: { table: 'invoices', input_map: { data: '{{state.n3_extract.output}}' } } },
      { id: 'n5_router',     type: 'flow.router',        config: { branch_on: '{{state.n3_extract.output.total_amount}}', conditions: [{ if: '>10000', goto: 'n6_human' }], default_goto: 'n7_slack' } },
      { id: 'n6_human',      type: 'flow.human_in_loop', config: { input_map: { invoice: '{{state.n3_extract.output}}' } } },
      { id: 'n7_slack',      type: 'mcp.slack',          config: { tool: 'post_message', input_map: { channel: '#finance', text: 'Invoice processed: {{state.n3_extract.output.vendor_name}} — ${{state.n3_extract.output.total_amount}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',  to: 'n2_ocr' },
      { from: 'n2_ocr',      to: 'n3_extract' },
      { from: 'n3_extract',  to: 'n4_db_write' },
      { from: 'n4_db_write', to: 'n5_router' },
      { from: 'n5_router',   to: 'n6_human',  condition: '>10000' },
      { from: 'n5_router',   to: 'n7_slack',  condition: 'default' },
      { from: 'n6_human',    to: 'n7_slack' },
    ],
    prompt_templates: {
      tmpl_extract_invoice: 'Extract the following fields from this invoice text and return as JSON: vendor_name, invoice_number, invoice_date, due_date, line_items, subtotal, tax, total_amount.\n\nInvoice text:\n{text}'
    }
  }),

  // ── 3. Lead Qualification & CRM Sync ────────────────────────────
  record({
    agent_id: 'ag_lead_qualification',
    name: 'Lead Qualification & CRM Sync',
    description: 'Scores inbound leads using LLM, enriches via REST API, updates Salesforce, and triggers email nurture sequences for qualified leads.',
    nodes: [
      { id: 'n1_trigger',   type: 'trigger.http',    config: {} },
      { id: 'n2_enrich',    type: 'data.rest_api',   config: { service: 'clearbit_enrich', input_map: { email: '{{state.input.email}}' } } },
      { id: 'n3_score',     type: 'llm.anthropic',   config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_score_lead', input_map: { lead: '{{state.input}}', enrichment: '{{state.n2_enrich.output}}' } } },
      { id: 'n4_crm',       type: 'mcp.salesforce',  config: { object: 'Lead', action: 'update', input_map: { id: '{{state.input.lead_id}}', score: '{{state.n3_score.output.score}}', tier: '{{state.n3_score.output.tier}}' } } },
      { id: 'n5_router',    type: 'flow.router',     config: { branch_on: '{{state.n3_score.output.tier}}', conditions: [{ if: 'hot', goto: 'n6_notify_sales' }, { if: 'warm', goto: 'n7_email' }], default_goto: 'n8_db_log' } },
      { id: 'n6_notify',    type: 'mcp.slack',       config: { tool: 'post_message', input_map: { channel: '#sales-hot-leads', text: '🔥 Hot lead: {{state.input.name}} ({{state.n3_score.output.score}}/100)' } } },
      { id: 'n7_email',     type: 'mcp.email',       config: { to: '{{state.input.email}}', subject: 'Welcome to Valogent', input_map: { name: '{{state.input.name}}' } } },
      { id: 'n8_db_log',    type: 'data.db_write',   config: { table: 'leads', input_map: { lead: '{{state.input}}', score: '{{state.n3_score.output}}' } } },
    ],
    edges: [
      { from: 'n1_trigger', to: 'n2_enrich' },
      { from: 'n2_enrich',  to: 'n3_score' },
      { from: 'n3_score',   to: 'n4_crm' },
      { from: 'n4_crm',     to: 'n5_router' },
      { from: 'n5_router',  to: 'n6_notify', condition: 'hot' },
      { from: 'n5_router',  to: 'n7_email',  condition: 'warm' },
      { from: 'n5_router',  to: 'n8_db_log', condition: 'default' },
    ],
    prompt_templates: {
      tmpl_score_lead: 'Score this lead from 0-100 and assign a tier (hot/warm/cold) based on their profile and enrichment data. Return JSON with: score (number), tier (string), reasoning (string).\n\nLead: {lead}\nEnrichment: {enrichment}'
    }
  }),

  // ── 4. RAG Knowledge Base Q&A ────────────────────────────────────
  record({
    agent_id: 'ag_knowledge_qa',
    name: 'RAG Knowledge Base Q&A',
    description: 'Answers user questions by retrieving relevant context from a vector store, generating a grounded response with Claude, and logging the interaction.',
    nodes: [
      { id: 'n1_trigger',  type: 'trigger.http',      config: {} },
      { id: 'n2_embed',    type: 'memory.vector_read', config: { collection: 'knowledge_base', top_k: 5, input_map: { query: '{{state.input.question}}' } } },
      { id: 'n3_answer',   type: 'llm.anthropic',     config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_rag_answer', input_map: { question: '{{state.input.question}}', context: '{{state.n2_embed.output.chunks}}' } } },
      { id: 'n4_log',      type: 'data.db_write',     config: { table: 'qa_logs', input_map: { question: '{{state.input.question}}', answer: '{{state.n3_answer.output.answer}}', sources: '{{state.n2_embed.output.sources}}' } } },
      { id: 'n5_cache',    type: 'memory.cache_set',  config: { key_template: 'qa:{{state.input.question_hash}}', ttl: 3600, input_map: { answer: '{{state.n3_answer.output}}' } } },
    ],
    edges: [
      { from: 'n1_trigger', to: 'n2_embed' },
      { from: 'n2_embed',   to: 'n3_answer' },
      { from: 'n3_answer',  to: 'n4_log' },
      { from: 'n4_log',     to: 'n5_cache' },
    ],
    prompt_templates: {
      tmpl_rag_answer: 'Answer the question using only the provided context. If the answer is not in the context, say so. Return JSON with: answer (string), confidence (high/medium/low), sources (array of strings).\n\nContext:\n{context}\n\nQuestion: {question}'
    }
  }),

  // ── 5. Incident Response Automation ─────────────────────────────
  record({
    agent_id: 'ag_incident_response',
    name: 'Incident Response Automation',
    description: 'Receives alerts, uses LLM to assess severity and draft runbook steps, creates PagerDuty incidents, posts to Slack war-room, and logs to DB.',
    nodes: [
      { id: 'n1_trigger',   type: 'trigger.event',   config: { source: 'cloudwatch', event_type: 'alarm' } },
      { id: 'n2_analyze',   type: 'llm.anthropic',   config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_incident_triage', input_map: { alert: '{{state.input}}' } } },
      { id: 'n3_pagerduty', type: 'mcp.pagerduty',   config: { tool: 'create_incident', service_id: 'PXXXXXX', input_map: { title: '{{state.n2_analyze.output.title}}', severity: '{{state.n2_analyze.output.severity}}', body: '{{state.n2_analyze.output.summary}}' } } },
      { id: 'n4_slack',     type: 'mcp.slack',       config: { tool: 'post_message', input_map: { channel: '#incidents', text: '🚨 *{{state.n2_analyze.output.title}}*\nSeverity: {{state.n2_analyze.output.severity}}\n{{state.n2_analyze.output.runbook}}' } } },
      { id: 'n5_db',        type: 'data.db_write',   config: { table: 'incidents', input_map: { alert: '{{state.input}}', analysis: '{{state.n2_analyze.output}}', pd_id: '{{state.n3_pagerduty.output.incident_id}}' } } },
      { id: 'n6_router',    type: 'flow.router',     config: { branch_on: '{{state.n2_analyze.output.severity}}', conditions: [{ if: 'critical', goto: 'n7_human' }], default_goto: 'n5_db' } },
      { id: 'n7_human',     type: 'flow.human_in_loop', config: { input_map: { incident: '{{state.n2_analyze.output}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',   to: 'n2_analyze' },
      { from: 'n2_analyze',   to: 'n3_pagerduty' },
      { from: 'n3_pagerduty', to: 'n4_slack' },
      { from: 'n4_slack',     to: 'n6_router' },
      { from: 'n6_router',    to: 'n7_human', condition: 'critical' },
      { from: 'n6_router',    to: 'n5_db',    condition: 'default' },
      { from: 'n7_human',     to: 'n5_db' },
    ],
    prompt_templates: {
      tmpl_incident_triage: 'Analyze this infrastructure alert and return JSON with: title (string), severity (critical/high/medium/low), summary (string), root_cause_hypothesis (string), runbook (bullet-point string of immediate steps).\n\nAlert: {alert}'
    }
  }),

  // ── 6. Contract Analysis & Approval ─────────────────────────────
  record({
    agent_id: 'ag_contract_analysis',
    name: 'Contract Analysis & Approval',
    description: 'Extracts key clauses from contracts using PDF parser + LLM, flags risky terms, routes high-risk contracts to legal review, then notifies stakeholders.',
    nodes: [
      { id: 'n1_trigger',  type: 'trigger.http',       config: {} },
      { id: 'n2_parse',    type: 'doc.pdf_parser',     config: { input_map: { files: '{{state.input.contract_file}}' }, extract: ['parties', 'term_length', 'payment_terms', 'termination_clause', 'liability_cap', 'sla'] } },
      { id: 'n3_analyze',  type: 'llm.anthropic',      config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_contract_analysis', input_map: { contract: '{{state.n2_parse.output}}' } } },
      { id: 'n4_router',   type: 'flow.router',        config: { branch_on: '{{state.n3_analyze.output.risk_level}}', conditions: [{ if: 'high', goto: 'n5_human' }, { if: 'medium', goto: 'n6_notify' }], default_goto: 'n6_notify' } },
      { id: 'n5_human',    type: 'flow.human_in_loop', config: { input_map: { contract: '{{state.n3_analyze.output}}' } } },
      { id: 'n6_notify',   type: 'mcp.email',          config: { to: '{{state.input.requester_email}}', subject: 'Contract review complete: {{state.input.contract_name}}', input_map: { analysis: '{{state.n3_analyze.output}}' } } },
      { id: 'n7_db',       type: 'data.db_write',      config: { table: 'contracts', input_map: { contract: '{{state.n2_parse.output}}', analysis: '{{state.n3_analyze.output}}' } } },
      { id: 'n8_notion',   type: 'mcp.notion',         config: { tool: 'create_page', input_map: { title: '{{state.input.contract_name}}', content: '{{state.n3_analyze.output.summary}}' } } },
    ],
    edges: [
      { from: 'n1_trigger', to: 'n2_parse' },
      { from: 'n2_parse',   to: 'n3_analyze' },
      { from: 'n3_analyze', to: 'n4_router' },
      { from: 'n4_router',  to: 'n5_human',  condition: 'high' },
      { from: 'n4_router',  to: 'n6_notify', condition: 'default' },
      { from: 'n5_human',   to: 'n6_notify' },
      { from: 'n6_notify',  to: 'n7_db' },
      { from: 'n7_db',      to: 'n8_notion' },
    ],
    prompt_templates: {
      tmpl_contract_analysis: 'Analyze this contract and return JSON with: risk_level (high/medium/low), summary (string), risky_clauses (array), missing_clauses (array), recommendations (array).\n\nContract data: {contract}'
    }
  }),

  // ── 7. Content Moderation Pipeline ──────────────────────────────
  record({
    agent_id: 'ag_content_moderation',
    name: 'Content Moderation Pipeline',
    description: 'Moderates user-generated content using LLM classification, auto-approves safe content, flags borderline for human review, and hard-blocks violations.',
    nodes: [
      { id: 'n1_trigger',  type: 'trigger.http',       config: {} },
      { id: 'n2_classify', type: 'llm.anthropic',      config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_moderate', input_map: { content: '{{state.input.text}}', context: '{{state.input.context}}' } } },
      { id: 'n3_router',   type: 'flow.router',        config: { branch_on: '{{state.n2_classify.output.verdict}}', conditions: [{ if: 'block', goto: 'n4_block' }, { if: 'review', goto: 'n5_human' }], default_goto: 'n6_approve' } },
      { id: 'n4_block',    type: 'data.db_write',      config: { table: 'blocked_content', input_map: { content: '{{state.input}}', reason: '{{state.n2_classify.output.reason}}' } } },
      { id: 'n5_human',    type: 'flow.human_in_loop', config: { input_map: { content: '{{state.input.text}}', classification: '{{state.n2_classify.output}}' } } },
      { id: 'n6_approve',  type: 'data.db_write',      config: { table: 'approved_content', input_map: { content: '{{state.input}}' } } },
      { id: 'n7_log',      type: 'data.db_write',      config: { table: 'moderation_log', input_map: { input: '{{state.input}}', verdict: '{{state.n2_classify.output.verdict}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',  to: 'n2_classify' },
      { from: 'n2_classify', to: 'n3_router' },
      { from: 'n3_router',   to: 'n4_block',  condition: 'block' },
      { from: 'n3_router',   to: 'n5_human',  condition: 'review' },
      { from: 'n3_router',   to: 'n6_approve',condition: 'default' },
      { from: 'n4_block',    to: 'n7_log' },
      { from: 'n5_human',    to: 'n7_log' },
      { from: 'n6_approve',  to: 'n7_log' },
    ],
    prompt_templates: {
      tmpl_moderate: 'Moderate this content and return JSON with: verdict (approve/review/block), confidence (0-1), categories (array of violated policies), reason (string).\n\nContent: {content}\nContext: {context}'
    }
  }),

  // ── 8. GitHub PR Code Review ─────────────────────────────────────
  record({
    agent_id: 'ag_pr_review',
    name: 'GitHub PR Code Review',
    description: 'Triggered by a PR webhook, fetches the diff, performs AI code review for bugs/security/style, posts a review comment on GitHub, and notifies Slack.',
    nodes: [
      { id: 'n1_trigger',  type: 'trigger.webhook',  config: { secret: 'gh_webhook_secret' } },
      { id: 'n2_fetch',    type: 'mcp.github',       config: { tool: 'get_pull_request_diff', repo: '{{state.input.repository.full_name}}', input_map: { pr_number: '{{state.input.pull_request.number}}' } } },
      { id: 'n3_review',   type: 'llm.anthropic',    config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_code_review', input_map: { diff: '{{state.n2_fetch.output.diff}}', title: '{{state.input.pull_request.title}}' } } },
      { id: 'n4_comment',  type: 'mcp.github',       config: { tool: 'create_review', repo: '{{state.input.repository.full_name}}', input_map: { pr_number: '{{state.input.pull_request.number}}', body: '{{state.n3_review.output.review}}', event: '{{state.n3_review.output.decision}}' } } },
      { id: 'n5_slack',    type: 'mcp.slack',        config: { tool: 'post_message', input_map: { channel: '#engineering', text: 'PR Review: {{state.input.pull_request.title}} — {{state.n3_review.output.decision}}' } } },
    ],
    edges: [
      { from: 'n1_trigger', to: 'n2_fetch' },
      { from: 'n2_fetch',   to: 'n3_review' },
      { from: 'n3_review',  to: 'n4_comment' },
      { from: 'n4_comment', to: 'n5_slack' },
    ],
    prompt_templates: {
      tmpl_code_review: 'Review this pull request diff for bugs, security issues, performance problems, and style violations. Return JSON with: decision (APPROVE/REQUEST_CHANGES/COMMENT), review (markdown string), issues (array of {severity, file, description}), score (0-10).\n\nPR Title: {title}\n\nDiff:\n{diff}'
    }
  }),

  // ── 9. Scheduled Data Sync & Report ─────────────────────────────
  record({
    agent_id: 'ag_data_sync_report',
    name: 'Scheduled Data Sync & Report',
    description: 'Runs on a daily schedule: pulls metrics from REST APIs in parallel, transforms and aggregates data, writes to DB, and emails a summary report.',
    nodes: [
      { id: 'n1_trigger',    type: 'trigger.schedule', config: { cron: '0 8 * * 1-5' } },
      { id: 'n2_parallel',   type: 'flow.parallel',    config: { branches: ['n3_fetch_sales', 'n4_fetch_ops'] } },
      { id: 'n3_sales',      type: 'data.rest_api',    config: { service: 'salesforce_api', input_map: { date: '{{state.input.date}}' } } },
      { id: 'n4_ops',        type: 'data.rest_api',    config: { service: 'ops_metrics_api', input_map: { date: '{{state.input.date}}' } } },
      { id: 'n5_merge',      type: 'flow.merge',       config: { strategy: 'all' } },
      { id: 'n6_transform',  type: 'flow.transform',   config: { mapping: { total_revenue: '{{state.n3_sales.output.revenue}}', uptime: '{{state.n4_ops.output.uptime}}' } } },
      { id: 'n7_db',         type: 'data.db_write',    config: { table: 'daily_metrics', input_map: { metrics: '{{state.n6_transform.output}}' } } },
      { id: 'n8_summarize',  type: 'llm.anthropic',    config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_daily_summary', input_map: { metrics: '{{state.n6_transform.output}}' } } },
      { id: 'n9_email',      type: 'mcp.email',        config: { to: 'leadership@company.com', subject: 'Daily Operations Report', input_map: { body: '{{state.n8_summarize.output.report}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',   to: 'n2_parallel' },
      { from: 'n2_parallel',  to: 'n3_sales' },
      { from: 'n2_parallel',  to: 'n4_ops' },
      { from: 'n3_sales',     to: 'n5_merge' },
      { from: 'n4_ops',       to: 'n5_merge' },
      { from: 'n5_merge',     to: 'n6_transform' },
      { from: 'n6_transform', to: 'n7_db' },
      { from: 'n7_db',        to: 'n8_summarize' },
      { from: 'n8_summarize', to: 'n9_email' },
    ],
    prompt_templates: {
      tmpl_daily_summary: 'Write a concise executive daily report (max 200 words) based on these metrics. Highlight wins, concerns, and one recommendation. Return JSON with: report (markdown string), status (green/yellow/red).\n\nMetrics: {metrics}'
    }
  }),

  // ── 10. Onboarding Automation ────────────────────────────────────
  record({
    agent_id: 'ag_user_onboarding',
    name: 'User Onboarding Automation',
    description: 'Orchestrates new user onboarding: personalises welcome content with LLM, provisions accounts via APIs, creates Jira tasks, and sends a Slack greeting.',
    nodes: [
      { id: 'n1_trigger',    type: 'trigger.http',     config: {} },
      { id: 'n2_personalise',type: 'llm.anthropic',    config: { model: 'claude-opus-4-6', prompt_template: 'tmpl_welcome', input_map: { user: '{{state.input.user}}', plan: '{{state.input.plan}}' } } },
      { id: 'n3_provision',  type: 'data.rest_api',    config: { service: 'provisioning_api', input_map: { user_id: '{{state.input.user.id}}', plan: '{{state.input.plan}}' } } },
      { id: 'n4_crm',        type: 'mcp.salesforce',   config: { object: 'Contact', action: 'create', input_map: { email: '{{state.input.user.email}}', name: '{{state.input.user.name}}', plan: '{{state.input.plan}}' } } },
      { id: 'n5_jira',       type: 'mcp.jira',         config: { tool: 'create_issue', project: 'ONBOARD', input_map: { summary: 'Onboard {{state.input.user.name}}', description: '{{state.n2_personalise.output.checklist}}' } } },
      { id: 'n6_email',      type: 'mcp.email',        config: { to: '{{state.input.user.email}}', subject: '{{state.n2_personalise.output.subject}}', input_map: { body: '{{state.n2_personalise.output.email_body}}' } } },
      { id: 'n7_slack',      type: 'mcp.slack',        config: { tool: 'post_message', input_map: { channel: '#new-users', text: '👋 Welcome {{state.input.user.name}} ({{state.input.plan}} plan)!' } } },
      { id: 'n8_db',         type: 'data.db_write',    config: { table: 'onboarding_log', input_map: { user: '{{state.input.user}}', provisioned_at: '{{state.n3_provision.output.timestamp}}' } } },
    ],
    edges: [
      { from: 'n1_trigger',    to: 'n2_personalise' },
      { from: 'n2_personalise',to: 'n3_provision' },
      { from: 'n3_provision',  to: 'n4_crm' },
      { from: 'n4_crm',        to: 'n5_jira' },
      { from: 'n5_jira',       to: 'n6_email' },
      { from: 'n6_email',      to: 'n7_slack' },
      { from: 'n7_slack',      to: 'n8_db' },
    ],
    prompt_templates: {
      tmpl_welcome: 'Create a personalised onboarding experience for this new user. Return JSON with: subject (email subject), email_body (markdown), checklist (markdown bullet list of onboarding steps tailored to their plan).\n\nUser: {user}\nPlan: {plan}'
    }
  }),

]

async function seed() {
  console.log(`\nSeeding ${FLOWS.length} flows into DocumentDB...\n`)
  const c = await col('flows')

  for (const flow of FLOWS) {
    await c.replaceOne(
      { flow_id: flow.flow_id },
      flow,
      { upsert: true }
    )
    console.log(`  ✓  ${flow.name}  (${flow.nodeCount} nodes, ${flow.edgeCount} edges)`)
  }

  console.log(`\nDone — ${FLOWS.length} flows upserted.\n`)
  await closeDb()
}

seed().catch(err => { console.error(err); process.exit(1) })
