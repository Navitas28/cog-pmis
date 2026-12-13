import { moveClockTo } from "./clock";

// TEST_NOW=2026-12-13T19:00:00Z runs tests as if it were that instant (00:30 in India), to check dates near midnight.
if (process.env.TEST_NOW) moveClockTo(process.env.TEST_NOW);
