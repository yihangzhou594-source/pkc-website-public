import {drainPointsAwards} from './prediction-points.mjs';
// No HTTP award endpoint or public state; configure cron only after approved migration.
export default {
 async scheduled(_controller,env){await drainPointsAwards(env);},
 async fetch(){return new Response('Not found',{status:404});}
};
