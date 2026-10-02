import "server-only";

/**
 * Demo hub: the synthetic "Northwind Builders (Demo)" Forma hub.
 *
 * - createDemoSource(): the HubSource over the local store (seeds the hub on first use)
 * - resetDemoHub(): deletes and regenerates the hub's projects (not Change Lab records — see services/seed)
 * - the generator's names and ids, for the seed and tests
 */

export { createDemoSource, resetDemoHub, DEMO_SOURCE_LABEL, type DemoProjectDoc } from "./source";
export {
  buildDemoHub,
  DEMO_DRIFT_PROJECTS,
  DEMO_ENTERPRISE_NAMES,
  DEMO_HUB_NAME,
  DEMO_PILOT_NAMES,
  DEMO_PROJECT_GROUPS,
  DEMO_REFERENCE_DATE,
  DEMO_TAKEOFF_PILOT_NAME,
  DEMO_TEMPLATE_NAMES,
  DEMO_WAVE1_NAMES,
  DEMO_COMPANIES,
  DEMO_ROLE_NAMES,
  demoProjectIdByName,
  type DemoHub,
} from "./hub";
