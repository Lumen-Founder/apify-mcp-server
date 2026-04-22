/**
 * Shared utility for searching and filtering actors.
 * Combines searchActorsByKeywords with filterRentalActors to prevent accidental omission
 * of the filtering step and reduce code duplication.
 */

import { ApifyClient } from '../apify_client.js';
import { ACTOR_PRICING_MODEL, INPUT_FIELDS_FALLBACK_LIMIT, INPUT_SCHEMA_FETCH_CONCURRENCY } from '../const.js';
import type { PaymentProvider } from '../payments/types.js';
import { actorDefinitionPrunedCache, inputFieldsCache } from '../state.js';
import type { ActorInputFieldsSummary, ActorInputSchema, ActorStoreList } from '../types.js';
import { runWithConcurrency } from './generic.js';
import { logHttpError } from './logging.js';

/**
 * Used in search Actors tool to search above the input supplied limit,
 * so we can safely filter out rental Actors from the search and ensure we return some results.
 */
const ACTOR_SEARCH_ABOVE_LIMIT = 50;
type ActorPricingModel = (typeof ACTOR_PRICING_MODEL)[keyof typeof ACTOR_PRICING_MODEL];

export type SearchAndFilterActorsOptions = {
    keywords: string;
    apifyToken: string;
    limit: number;
    offset: number;
    paymentProvider?: PaymentProvider;
    userRentedActorIds?: string[];
};

export async function searchActorsByKeywords(
    search: string,
    apifyToken: string,
    limit: number | undefined = undefined,
    offset: number | undefined = undefined,
    allowsAgenticUsers: boolean | undefined = undefined,
): Promise<ActorStoreList[]> {
    const client = new ApifyClient({ token: apifyToken });
    const storeClient = client.store();
    if (allowsAgenticUsers !== undefined) storeClient.params = { ...storeClient.params, allowsAgenticUsers };

    const results = await storeClient.list({ search, limit, offset });
    return results.items as ActorStoreList[];
}

/**
 * Search actors by keywords and filter rental actors.
 * This combines two operations that should always happen together to ensure consistency.
 *
 * @param options Search and filter options
 * @returns Array of filtered actors, limited to the specified limit
 */
export async function searchAndFilterActors(
    options: SearchAndFilterActorsOptions,
): Promise<ActorStoreList[]> {
    const { keywords, apifyToken, limit, offset, paymentProvider, userRentedActorIds } = options;

    const actors = await searchActorsByKeywords(
        keywords,
        apifyToken,
        limit + ACTOR_SEARCH_ABOVE_LIMIT,
        offset,
        paymentProvider ? true : undefined,
    );

    return filterRentalActors(actors || [], userRentedActorIds || []).slice(0, limit) as ActorStoreList[];
}

/**
 * Filters out actors with the 'FLAT_PRICE_PER_MONTH' pricing model (rental actors),
 * unless the actor's ID is present in the user's rented actor IDs list.
 *
 * This is necessary because the Store list API does not support filtering by multiple pricing models at once.
 *
 * @param actors - Array of ActorStorePruned objects to filter.
 * @param userRentedActorIds - Array of Actor IDs that the user has rented.
 * @returns Array of Actors excluding those with 'FLAT_PRICE_PER_MONTH' pricing model (= rental Actors),
 *  except for Actors that the user has rented (whose IDs are in userRentedActorIds).
 */
export function filterRentalActors(
    actors: ActorStoreList[],
    userRentedActorIds: string[],
): ActorStoreList[] {
    // Store list API does not support filtering by two pricing models at once,
    // so we filter the results manually after fetching them.
    return actors.filter((actor) => (
        actor.currentPricingInfo.pricingModel as ActorPricingModel) !== ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH
        || userRentedActorIds.includes(actor.id),
    );
}

/**
 * Extract minimal field info (name, type, required) from an ActorInputSchema.
 *
 * Heuristic: Apify Actor input schemas use `sectionCaption` to group fields into UI sections.
 * Fields before the first sectionCaption are the "main" inputs (e.g. search query, URL, limit).
 * Fields after are advanced config (proxy, custom code, deprecated, etc.).
 *
 * We return only the first section to keep search results compact.
 * Fallback: if no sectionCaption exists, cap at INPUT_FIELDS_FALLBACK_LIMIT fields.
 */
export function extractInputFields(input: ActorInputSchema): ActorInputFieldsSummary {
    const entries = Object.entries(input.properties ?? {});
    const requiredSet = new Set(input.required ?? []);

    // Find the index of the first field with sectionCaption
    const firstSectionIdx = entries.findIndex(
        ([, prop]) => 'sectionCaption' in (prop as Record<string, unknown>),
    );

    // If sectionCaption found, take only fields before it; otherwise cap at fallback limit
    const selectedEntries = firstSectionIdx > 0
        ? entries.slice(0, firstSectionIdx)
        : entries.slice(0, INPUT_FIELDS_FALLBACK_LIMIT);

    return {
        fields: selectedEntries.map(([name, prop]) => ({
            name,
            type: prop.type ?? 'unknown',
            required: requiredSet.has(name),
        })),
        totalCount: entries.length,
    };
}

/**
 * Look up cached input fields for an actor by fullName.
 * Checks actorDefinitionPrunedCache for a cached definition with input schema.
 * Returns null on cache miss.
 */
function getCachedInputFields(fullName: string): ActorInputFieldsSummary | null {
    // Check dedicated input fields cache first
    const cached = inputFieldsCache.get(fullName);
    if (cached) return cached;

    // Fall back to full actor definition cache (populated by fetch-actor-details / call-actor)
    const cachedDef = actorDefinitionPrunedCache.get(fullName);
    if (cachedDef?.definition?.input) {
        const summary = extractInputFields(cachedDef.definition.input);
        inputFieldsCache.set(fullName, summary);
        return summary;
    }
    return null;
}

/**
 * Fetch input schema fields for a single actor from the API.
 * Returns null on failure.
 */
async function fetchInputFieldsForActor(
    fullName: string,
    apifyClient: ApifyClient,
): Promise<ActorInputFieldsSummary | null> {
    try {
        const buildClient = await apifyClient.actor(fullName).defaultBuild();
        const build = await buildClient.get();
        if (build?.actorDefinition?.input) {
            const input = build.actorDefinition.input as ActorInputSchema;
            const summary = extractInputFields(input);
            inputFieldsCache.set(fullName, summary);
            return summary;
        }
        return null;
    } catch (error) {
        logHttpError(error, `Failed to fetch input schema for '${fullName}'`, { actorName: fullName });
        return null;
    }
}

/**
 * Fetch input schemas for a list of actors with bounded concurrency.
 * Checks caches for hits, fetches misses from API.
 * Returns a Map<actorFullName, ActorInputFieldsSummary>.
 */
export async function fetchInputFieldsForActors(
    actors: ActorStoreList[],
    apifyClient: ApifyClient,
): Promise<Map<string, ActorInputFieldsSummary>> {
    const result = new Map<string, ActorInputFieldsSummary>();

    // Resolve cache hits first
    const toFetch: { fullName: string }[] = [];
    for (const actor of actors) {
        const fullName = `${actor.username}/${actor.name}`;
        const cached = getCachedInputFields(fullName);
        if (cached) {
            result.set(fullName, cached);
        } else {
            toFetch.push({ fullName });
        }
    }

    // Fetch cache misses with bounded concurrency
    await runWithConcurrency(toFetch, INPUT_SCHEMA_FETCH_CONCURRENCY, async ({ fullName }) => {
        const summary = await fetchInputFieldsForActor(fullName, apifyClient);
        if (summary) {
            result.set(fullName, summary);
        }
    });

    return result;
}
