import * as dotenv from 'dotenv';

export default async function globalSetup() {
  dotenv.config({ path: '.env' });
  dotenv.config({ path: '.env.local' });
}
