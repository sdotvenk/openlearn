
export const VIEW_MARKUP = `- <ol-graph title="…" domain="-5 5" x-label="…" y-label="…"><ol-fn label="…">a*sin(k*x)</ol-fn><ol-param name="a" min="0" max="2" value="1"></ol-param><ol-point x="0" y="0">label</ol-point></ol-graph> (expressions use x, + - * / ^, sin cos tan exp ln sqrt abs, pi, e and parameter names)
- <ol-steps title="…"><ol-problem>…</ol-problem><ol-step title="…">What to do and why.<ol-work>3x = 15</ol-work></ol-step><ol-conclusion>…</ol-conclusion></ol-steps>
- <ol-quiz title="…"><ol-question>Prompt<ol-choice>…</ol-choice><ol-choice correct>…</ol-choice><ol-explain>Why</ol-explain></ol-question></ol-quiz> (a number answer: <ol-question answer="9.8" tolerance="0.1" unit="m/s²">; a written answer: <ol-model-answer>…</ol-model-answer> in place of choices)
- <ol-diagram title="…" direction="LR"><ol-node id="a">Label</ol-node><ol-node id="b" emphasis>Label</ol-node><ol-edge from="a" to="b">label</ol-edge></ol-diagram>`;

export const BOOK_BLOCK_MARKUP = `- <ol-table title="…" row-headers recall><table><thead><tr><th>…</th></tr></thead><tbody><tr><td>…</td></tr></tbody></table></ol-table>: cells may hold simple HTML and LaTeX; recall starts the cells covered; speak needs data-spec (below).
- <ol-match title="…"><ol-pair><ol-left>term</ol-left><ol-right image="materials/…png" say="…" lang="fr">meaning</ol-right></ol-pair>…</ol-match>: results go to the activity log.
- <ol-cards deck="…"><ol-card cite="…" concept="…"><ol-front>…</ol-front><ol-back>…</ol-back></ol-card>…</ol-cards>: flipped inline and added to Study reviews with one tap.
- <ol-example title="…" try-first><ol-problem>…</ol-problem><ol-step title="…">…<ol-work>…</ol-work></ol-step><ol-answer>…</ol-answer></ol-example>
- <ol-callout data-kind="definition|theorem|rule|exception|mistake|tip|note|example" data-title="…">ordinary HTML inside</ol-callout>
- <ol-figure src="materials/…png" alt="…" caption="…" quiz><ol-region x="10" y="20" w="15" h="10">label</ol-region></ol-figure>: regions in percent; quiz hides the labels.
- <ol-code language="python" editable><pre>code, with &lt; escaped</pre><ol-output>what it prints</ol-output><ol-note>…</ol-note></ol-code>
- <ol-audio lang="es" rate="0.9" transcript="after" repeat>Text spoken with the device's voice</ol-audio> (or src="a sound file in the course")
- <ol-dialogue title="…" lang="fr" practice><ol-line role="Ana" translation="…">Bonjour !</ol-line><ol-line role="Luc">…</ol-line></ol-dialogue>
Settings that need a list of objects not shown here (a table's speak column, a graph's data series, role voices) go in the JSON form instead: data-spec='{…}' in single quotes, with every apostrophe in the text written as &#39;.`;

export const KIT_MARKUP = `- Live controls share values by name with everything else on the page: <ol-slider name="k" min="0" max="5" step="0.1" value="1">Spring constant</ol-slider>, <ol-number name="m" value="2" unit="kg">Mass</ol-number>, <ol-toggle name="damped">Damping</ol-toggle>, <ol-select name="mode" options="sine, square">Wave</ol-select>.
- What follows them: <ol-plot domain="0 10" range="-2 2" x-label="t" y-label="x"><ol-fn label="…">exp(-c*x)*cos(sqrt(k/m)*x)</ol-fn><ol-point x="t0" y="sin(t0)">now</ol-point></ol-plot>, <ol-value expr="sqrt(k/m)" digits="2" unit="rad/s"></ol-value>, and <ol-show when="mode == square">…</ol-show> (also k > 2, or a toggle's name).
- Layout with the course's look and spacing built in: <ol-row>, <ol-stack>, <ol-grid> (columns that wrap to fit), <ol-panel> (a surface).`;
