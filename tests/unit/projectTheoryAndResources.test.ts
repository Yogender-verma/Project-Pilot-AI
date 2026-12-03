import { describe, it, expect } from 'vitest';
import { validateDataDirectory } from '@/lib/data/validate';

describe('Part 2 & 5: Curated project theory, 5 commit milestones, and verified skill resources', () => {
  it('ensures every one of the 36 project templates has 5 conventional commit milestones and complete theory', () => {
    const bundle = validateDataDirectory(process.cwd());
    expect(bundle.projectsByRole.size).toBe(4);

    let templateCount = 0;
    let milestoneCount = 0;
    for (const [roleSlug, projFile] of bundle.projectsByRole.entries()) {
      expect(projFile.templates).toHaveLength(9);
      for (const tpl of projFile.templates) {
        templateCount += 1;
        expect(tpl.milestones, `${roleSlug}/${tpl.title}`).toHaveLength(5);

        const seenCommits = new Set<string>();
        tpl.milestones.forEach((ms, idx) => {
          milestoneCount += 1;
          expect(ms.orderIndex).toBe(idx + 1);
          expect(ms.commitMessage?.trim().length).toBeGreaterThan(5);
          expect(ms.commitMessage).toMatch(/^[a-z]+(\([a-z0-9-]+\))?:\s+\S/);
          expect(ms.expectedOutcome?.trim().length).toBeGreaterThan(5);
          const norm = ms.commitMessage!.trim().toLowerCase();
          expect(seenCommits.has(norm), `Duplicate commit in ${tpl.title}`).toBe(false);
          seenCommits.add(norm);
        });

        expect(tpl.theory).toBeDefined();
        expect(tpl.theory!.plan.trim().length).toBeGreaterThan(20);
        expect(tpl.theory!.architecture.trim().length).toBeGreaterThan(20);
        expect(tpl.theory!.techStack.length).toBeGreaterThanOrEqual(2);
        expect(tpl.theory!.steps).toHaveLength(5);
        for (let stepNum = 1; stepNum <= 5; stepNum += 1) {
          const step = tpl.theory!.steps.find((s) => s.stepNumber === stepNum);
          expect(step, `${tpl.title} step ${stepNum}`).toBeDefined();
          expect(step!.whatToBuild.trim().length).toBeGreaterThan(10);
          expect(step!.commonMistakes.length).toBeGreaterThanOrEqual(1);
        }
      }
    }

    expect(templateCount).toBe(36);
    expect(milestoneCount).toBe(180);
  });

  it('ensures all 57 skills include at least 2 valid https:// curated resources', () => {
    const bundle = validateDataDirectory(process.cwd());
    expect(bundle.skills).toHaveLength(57);

    let totalResources = 0;
    for (const skill of bundle.skills) {
      expect(skill.resources.length, `skill ${skill.slug}`).toBeGreaterThanOrEqual(2);
      for (const res of skill.resources) {
        totalResources += 1;
        expect(res.title.trim().length).toBeGreaterThan(0);
        expect(res.url.startsWith('https://')).toBe(true);
      }
    }

    expect(totalResources).toBeGreaterThanOrEqual(114);
  });
});
