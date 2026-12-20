#!/usr/bin/env node
// Public guest connections never initialize the staff client.
import { guest } from '../src/guest.js';

try {
  const args = process.argv.slice(2);
  if (!args.length || args[0] === '--help') {
    console.log(`HelloCrew · Saved stores for Codex

  hellocrew inspect URL                Check the location and available tools
  hellocrew add URL PUBLICATION_ID     Save this store after approval
  hellocrew remove URL PUBLICATION_ID  Forget just this store

Restart Codex after changing your stores. No staff login is needed.`);
  } else {
    const value = await guest(args);
    if (value) console.log(JSON.stringify(value, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
