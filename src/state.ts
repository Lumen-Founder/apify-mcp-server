import {
    ACTOR_CACHE_MAX_SIZE,
    ACTOR_CACHE_TTL_SECS,
    APIFY_DOCS_CACHE_MAX_SIZE,
    APIFY_DOCS_CACHE_TTL_SECS,
    MCP_SERVER_CACHE_MAX_SIZE,
    MCP_SERVER_CACHE_TTL_SECS,
} from './const.js';
import type { ActorDefinitionWithInfo, ActorInputFieldsSummary, ApifyDocsSearchResult } from './types.js';
import { TTLLRUCache } from './utils/ttl_lru.js';

export const actorDefinitionPrunedCache = new TTLLRUCache<ActorDefinitionWithInfo>(ACTOR_CACHE_MAX_SIZE, ACTOR_CACHE_TTL_SECS);
/**
 * Lightweight cache for extracted input field summaries, keyed by actor fullName.
 * Separate from actorDefinitionPrunedCache because that cache requires ActorDefinitionWithInfo
 * (both definition + actor info), and actor info needs an extra actor.get() API call
 * that we want to avoid during search enrichment.
 */
export const inputFieldsCache = new TTLLRUCache<ActorInputFieldsSummary>(ACTOR_CACHE_MAX_SIZE, ACTOR_CACHE_TTL_SECS);
export const searchApifyDocsCache = new TTLLRUCache<ApifyDocsSearchResult[]>(APIFY_DOCS_CACHE_MAX_SIZE, APIFY_DOCS_CACHE_TTL_SECS);
/** Stores processed Markdown content */
export const fetchApifyDocsCache = new TTLLRUCache<string>(APIFY_DOCS_CACHE_MAX_SIZE, APIFY_DOCS_CACHE_TTL_SECS);
/**
 * Stores MCP server resolution per actor:
 * - false: not an MCP server
 * - string: MCP server URL
 */
export const mcpServerCache = new TTLLRUCache<boolean | string>(MCP_SERVER_CACHE_MAX_SIZE, MCP_SERVER_CACHE_TTL_SECS);
