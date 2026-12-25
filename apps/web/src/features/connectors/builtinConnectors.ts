import type { CreateCustomNodeRequest } from "@/api/types"

export type MarketplaceConnectorBlueprint = {
  id: string
  vendor: string
  summary: string
  authHint: string
  request: CreateCustomNodeRequest
}

export const MARKETPLACE_BLUEPRINTS: MarketplaceConnectorBlueprint[] = [
  {
    id: "slack-webhook",
    vendor: "Slack / Discord",
    summary: "POST rich updates or finished script alerts directly to a channel webhook.",
    authHint: "Replace the webhook path with your incoming webhook URL.",
    request: {
      displayName: "Slack / Discord Alert",
      description: "Send a JSON message payload to a Slack or Discord incoming webhook.",
      category: "action",
      visibility: "PRIVATE",
      connector: {
        method: "POST",
        urlTemplate: "https://hooks.slack.com/services/REPLACE/ME/HERE",
        headerAllowlist: ["Content-Type"],
        timeoutSeconds: 15,
        maxResponseBytes: 65536,
        maxRedirects: 0,
        requiresHeaderAuth: false,
      },
    },
  },
  {
    id: "telegram-bot",
    vendor: "Telegram",
    summary: "Deliver daily research digests or gate alerts via the Telegram Bot API.",
    authHint: "Pass bot_token in the URL template or store it in Credentials.",
    request: {
      displayName: "Telegram Message",
      description: "Call Telegram Bot sendMessage endpoint with chat_id and text.",
      category: "action",
      visibility: "PRIVATE",
      connector: {
        method: "POST",
        urlTemplate: "https://api.telegram.org/bot{{bot_token}}/sendMessage",
        headerAllowlist: ["Content-Type"],
        timeoutSeconds: 15,
        maxResponseBytes: 65536,
        maxRedirects: 0,
        requiresHeaderAuth: false,
      },
    },
  },
  {
    id: "notion-page",
    vendor: "Notion",
    summary: "Save AI scripts, video outlines, or research briefs as structured Notion pages.",
    authHint: "Attach an http_header_auth credential with Authorization and Notion-Version headers.",
    request: {
      displayName: "Notion Create Page",
      description: "Create a new page inside a Notion database using the official REST API.",
      category: "action",
      visibility: "PRIVATE",
      connector: {
        method: "POST",
        urlTemplate: "https://api.notion.com/v1/pages",
        headerAllowlist: ["Authorization", "Notion-Version", "Content-Type"],
        timeoutSeconds: 30,
        maxResponseBytes: 1048576,
        maxRedirects: 2,
        requiresHeaderAuth: true,
      },
    },
  },
  {
    id: "github-issue",
    vendor: "GitHub",
    summary: "Create tracking issues automatically from triaged feedback or research findings.",
    authHint: "Attach an http_header_auth credential with a fine-grained Bearer token.",
    request: {
      displayName: "GitHub Create Issue",
      description: "Open a GitHub issue in a target repository via REST API.",
      category: "action",
      visibility: "PRIVATE",
      connector: {
        method: "POST",
        urlTemplate: "https://api.github.com/repos/{{owner}}/{{repo}}/issues",
        headerAllowlist: ["Authorization", "Accept", "Content-Type"],
        timeoutSeconds: 20,
        maxResponseBytes: 524288,
        maxRedirects: 1,
        requiresHeaderAuth: true,
      },
    },
  },
  {
    id: "airtable-record",
    vendor: "Airtable",
    summary: "Log workflow outputs, topics, or content calendars into an Airtable base.",
    authHint: "Attach an http_header_auth credential with your Airtable PAT Bearer token.",
    request: {
      displayName: "Airtable Add Record",
      description: "Insert a record into an Airtable table via REST API.",
      category: "action",
      visibility: "PRIVATE",
      connector: {
        method: "POST",
        urlTemplate: "https://api.airtable.com/v0/{{base_id}}/{{table_name}}",
        headerAllowlist: ["Authorization", "Content-Type"],
        timeoutSeconds: 20,
        maxResponseBytes: 524288,
        maxRedirects: 1,
        requiresHeaderAuth: true,
      },
    },
  },
]
