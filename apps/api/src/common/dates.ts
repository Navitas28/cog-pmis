/** Today as an ISO date "YYYY-MM-DD" in UTC. */
export const today = () => new Date().toISOString().slice(0, 10);
