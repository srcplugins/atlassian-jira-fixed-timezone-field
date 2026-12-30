import { forgeContract } from './forge-contract.mjs';

/**
 * The shared double, with the app's own requests (`asApp`) answered from the same queue and
 * recorded as the app's. Only the zone resolver's configuration read is made as the app.
 */
export function sdkWithApp(...responses) {
  const sdk = forgeContract(...responses);
  // The shared double types asApp as throwing; this one answers.
  /** @type {any} */ (sdk.api).asApp = () => ({
    requestJira: async (path, options) => {
      const response = await sdk.api.asUser().requestJira(path, options);
      sdk.calls.at(-1).actor = 'asApp';
      return response;
    },
  });
  return sdk;
}
