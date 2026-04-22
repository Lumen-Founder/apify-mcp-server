import { describe, expect, it } from 'vitest';

import type { ActorInputSchema } from '../../src/types.js';
import { extractInputFields } from '../../src/utils/actor_search.js';

describe('extractInputFields', () => {
    it('extracts required and optional fields', () => {
        const input: ActorInputSchema = {
            type: 'object',
            properties: {
                url: { title: 'URL', description: 'Target URL', type: 'string' },
                maxResults: { title: 'Max results', description: 'Limit', type: 'number' },
            },
            required: ['url'],
        };
        const result = extractInputFields(input);
        expect(result.fields).toEqual([
            { name: 'url', type: 'string', required: true },
            { name: 'maxResults', type: 'number', required: false },
        ]);
        expect(result.totalCount).toBe(2);
    });

    it('returns empty array for empty properties', () => {
        const input: ActorInputSchema = { type: 'object', properties: {} };
        const result = extractInputFields(input);
        expect(result.fields).toEqual([]);
        expect(result.totalCount).toBe(0);
    });

    it('treats all fields as optional when required is missing', () => {
        const input: ActorInputSchema = {
            type: 'object',
            properties: { query: { title: 'Query', description: 'Search query', type: 'string' } },
        };
        const result = extractInputFields(input);
        expect(result.fields).toEqual([{ name: 'query', type: 'string', required: false }]);
        expect(result.totalCount).toBe(1);
    });

    it('falls back to unknown when type is missing', () => {
        const input: ActorInputSchema = {
            type: 'object',
            properties: { data: { title: 'Data', description: 'Input data' } as never },
        };
        const result = extractInputFields(input);
        expect(result.fields).toEqual([{ name: 'data', type: 'unknown', required: false }]);
    });

    it('returns only fields before the first sectionCaption', () => {
        const input = {
            type: 'object',
            properties: {
                query: { title: 'Query', description: 'Search', type: 'string' },
                limit: { title: 'Limit', description: 'Max', type: 'number' },
                // sectionCaption marks the start of an advanced section
                proxy: { title: 'Proxy', description: 'Proxy config', type: 'object', sectionCaption: 'Advanced' },
                debug: { title: 'Debug', description: 'Debug mode', type: 'boolean' },
            },
        } as unknown as ActorInputSchema;

        const result = extractInputFields(input);
        expect(result.fields).toEqual([
            { name: 'query', type: 'string', required: false },
            { name: 'limit', type: 'number', required: false },
        ]);
        expect(result.totalCount).toBe(4);
    });

    it('caps at fallback limit when no sectionCaption exists', () => {
        const props: Record<string, { title: string; description: string; type: string }> = {};
        for (let i = 0; i < 20; i++) {
            props[`field${i}`] = { title: `Field ${i}`, description: `Desc ${i}`, type: 'string' };
        }
        const input = { type: 'object', properties: props } as unknown as ActorInputSchema;

        const result = extractInputFields(input);
        expect(result.fields).toHaveLength(10); // INPUT_FIELDS_FALLBACK_LIMIT
        expect(result.totalCount).toBe(20);
    });
});
