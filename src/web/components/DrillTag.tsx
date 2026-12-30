/** Marks a failure drill's monitor or incident, so it's never mistaken for a real one. */
export function DrillTag() {
  return <span className="drill-tag">Drill</span>;
}
