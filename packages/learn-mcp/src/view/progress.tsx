import { LEVEL_NAMES, type ProgressSpec } from "../spec.js"

export function ProgressView({ spec }: { spec: ProgressSpec }) {
  const total = spec.subskills.reduce((sum, skill) => sum + skill.level, 0)
  const percent = Math.round((100 * total) / (5 * spec.subskills.length))
  const reached = spec.subskills.filter((skill) => skill.level >= spec.target).length
  return (
    <section>
      <h1>{spec.topic}</h1>
      <div className="summary">
        <strong>{percent}%</strong>
        <span>{reached} of {spec.subskills.length} skills at target ({spec.target}/5)</span>
        {spec.updatedAt ? <span>Updated {spec.updatedAt.slice(0, 10)}</span> : null}
      </div>
      <div className="skills" role="list">
        {spec.subskills.map((skill) => (
          <div key={skill.name} className="skill" role="listitem" aria-label={`${skill.name}: level ${skill.level} of 5`}>
            <div className="skill-name">{skill.name}{skill.notes ? <small>{skill.notes}</small> : null}</div>
            <div className="bar">
              <div className={skill.level >= spec.target ? "bar-fill done" : "bar-fill"} style={{ width: `${(skill.level / 5) * 100}%` }} />
              <div className="bar-target" style={{ left: `calc(${(spec.target / 5) * 100}% - 1px)` }} title={`Target ${spec.target}/5`} />
            </div>
            <div className="level" title={LEVEL_NAMES.at(skill.level)}>{skill.level}/5</div>
          </div>
        ))}
      </div>
      {spec.misconceptions.length ? (
        <ul className="misconceptions">{spec.misconceptions.map((item) => <li key={item}>{item}</li>)}</ul>
      ) : null}
    </section>
  )
}
