import { readFileSync, existsSync } from 'node:fs';
import { proof } from '../src/lib/earnProof.ts';
const path = '/var/lib/denpay-devnet/pilot.json';
const state = existsSync(path) ? JSON.parse(readFileSync(path)) : { accounts: {}, ratings: {} };
const participants = Object.entries(state.accounts).filter(([owner]) => owner !== proof.owner);
console.log(
  JSON.stringify(
    {
      externalWalletsEnrolled: participants.length,
      externalWalletsCompleted: participants.filter(([, a]) => a.completed).length,
      anonymousResponses: state.ratings,
    },
    null,
    2,
  ),
);
