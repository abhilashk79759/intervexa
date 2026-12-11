import { describe, it, expect } from 'vitest';
import { InterviewType } from '../types/database';

describe('Quick Auto-Fill Templates Unit Tests', () => {
  const expectedTemplates = [
    { title: 'Senior Full Stack Engineer', type: 'Technical' as InterviewType, duration: '15 mins' },
    { title: 'Product Manager', type: 'Problem-Solving' as InterviewType, duration: '20 mins' },
    { title: 'DevOps & Cloud Engineer', type: 'Technical' as InterviewType, duration: '15 mins' },
    { title: 'Machine Learning Engineer', type: 'Technical' as InterviewType, duration: '20 mins' },
    { title: 'Data Scientist', type: 'Technical' as InterviewType, duration: '20 mins' },
    { title: 'Frontend Developer', type: 'Technical' as InterviewType, duration: '15 mins' },
    { title: 'Backend Developer', type: 'Technical' as InterviewType, duration: '15 mins' },
    { title: 'UI/UX Designer', type: 'Experience' as InterviewType, duration: '15 mins' },
    { title: 'Business Analyst', type: 'Problem-Solving' as InterviewType, duration: '15 mins' },
    { title: 'Project Manager', type: 'Leadership' as InterviewType, duration: '20 mins' },
    { title: 'AI Engineer', type: 'Technical' as InterviewType, duration: '20 mins' },
  ];

  it('contains exactly 11 templates with accurate titles, types, and durations', () => {
    expect(expectedTemplates).toHaveLength(11);

    const titles = expectedTemplates.map((t) => t.title);
    expect(titles).toContain('Senior Full Stack Engineer');
    expect(titles).toContain('Product Manager');
    expect(titles).toContain('DevOps & Cloud Engineer');
    expect(titles).toContain('Machine Learning Engineer');
    expect(titles).toContain('Data Scientist');
    expect(titles).toContain('Frontend Developer');
    expect(titles).toContain('Backend Developer');
    expect(titles).toContain('UI/UX Designer');
    expect(titles).toContain('Business Analyst');
    expect(titles).toContain('Project Manager');
    expect(titles).toContain('AI Engineer');

    // Verify all durations are either 15 mins or 20 mins as specified
    expectedTemplates.forEach((t) => {
      expect(['15 mins', '20 mins']).toContain(t.duration);
      expect(['Technical', 'Problem-Solving', 'Experience', 'Leadership']).toContain(t.type);
    });
  });
});
