import { describe, expect, it } from 'vitest';
import { DEMO_SKILLS, detectSkillConflicts, skillSvg } from '../src/core/agentHudEngine.ts';
import { analyzeSkillFiles, parseFrontmatter } from '../src/core/skillFiles.ts';

const skill = (name: string, description: string, body = '') => ({ path: `skills/${name}/SKILL.md`, text: `---\nname: ${name}\ndescription: ${description}\n---\n${body}` });

describe('SKILL.md files', () => {
  it('reads the YAML forms that front matter uses', () => {
    const fields = parseFrontmatter('\uFEFF---\r\nname: "a-b" \r\ndescription: >\r\n  one\r\n  two\r\nplain: it is: fine\r\n  and goes on\r\ntools:\r\n- Read\r\n- \'It\'\'s\'\r\nlist: [x, "y"]\r\nempty:\r\n---\r\nname: not this\r\n');
    expect({ ...fields }).toEqual({ name: 'a-b', description: 'one two', plain: 'it is: fine and goes on', tools: ['Read', "It's"], list: ['x', 'y'], empty: '' });
    expect(parseFrontmatter('# no front matter')).toBeNull();
    expect(parseFrontmatter('---\nname: open')).toBeNull();
  });

  it('leaves comments out of values, and reads nothing as nothing', () => {
    const fields = parseFrontmatter(`---\nname: "a-b" # the name\nsingle: 'it''s # here' # note\nfolded: >- # note\n  one\n  two\nbelow:\n  # note\n  text\nnone: # to do\ntilde: ~\nnil: null\nquoted: "null"\n---\n`);
    expect({ ...fields }).toEqual({ name: 'a-b', single: "it's # here", folded: 'one two', below: 'text', none: '', tilde: '', nil: '', quoted: 'null' });
    const { problems } = analyzeSkillFiles([
      { path: 'x/a-b/SKILL.md', text: '---\nname: "a-b" # ok\ndescription: Turns invoices into ledgers\n---' },
      { path: 'x/empty/SKILL.md', text: '---\nname: empty\ndescription: # to do\n---' },
    ]);
    expect(problems.map((p) => `${p.path} ${p.detail.split(',')[0]}`)).toEqual(['x/empty/SKILL.md no description']);
  });

  it('reports what breaks loading, and names used twice', () => {
    const { problems, conflicts } = analyzeSkillFiles([
      skill('good', 'Turns invoices into ledgers'),
      { path: 'other/good/SKILL.md', text: '---\nname: good\ndescription: Paints pictures\n---' },
      { path: 'x/Bad_Name/SKILL.md', text: '---\nname: Bad_Name\n---' },
      { path: 'x/folder/SKILL.md', text: `---\nname: different\ndescription: ${'long '.repeat(300)}\n---` },
      { path: 'x/none/SKILL.md', text: 'hello' },
    ]);
    expect(problems.map((p) => p.detail.split(/[,;]| must/)[0])).toEqual(['name "Bad_Name"', 'no description', 'name "different" differs from its folder "folder"', 'description has 1499 characters', 'no front matter between two --- lines at the top']);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].severity).toBe('conflict');
  });

  it('finds descriptions about the same subject and leaves others alone', () => {
    const { conflicts, skills } = analyzeSkillFiles([
      skill('pdf-forms', 'Fill PDF forms, extract tables and merge documents', 'Then use sql-tuner.'),
      skill('pdf-tables', 'Extract tables from PDF documents and merge forms'),
      skill('sql-tuner', 'Explain slow queries in Postgres and propose indexes'),
    ]);
    expect(conflicts.map((c) => c.id)).toEqual(['skills/pdf-forms/SKILL.md::skills/pdf-tables/SKILL.md']);
    expect(skills[0].handoffs).toEqual(['skills/sql-tuner/SKILL.md']);
  });

  it('the picture stays valid XML when a skill has markup in its name', () => {
    const svg = skillSvg([{ ...DEMO_SKILLS[0], name: 'a<b> & "c"' }], detectSkillConflicts(DEMO_SKILLS));
    expect(svg).toContain('a&lt;b&gt; &amp; &quot;c&quot;');
  });
});
