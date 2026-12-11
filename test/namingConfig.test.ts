import { describe, it, expect } from 'vitest';
import { APP_FULL_NAME, APP_HEADER_NAME, APP_TAGLINE } from '../config/appConfig';

describe('Application Naming & Branding Configuration Tests', () => {
  it('strictly adheres to the central naming rules', () => {
    // 1. Full name is strictly "IntelliInterview"
    expect(APP_FULL_NAME).toBe('IntelliInterview');

    // 2. Header navbar text is "IntelliInterview"
    expect(APP_HEADER_NAME).toBe('IntelliInterview');

    // 3. Subtitle / description is strictly "ML-Based Mock Interview and Skill Evaluation System"
    expect(APP_TAGLINE).toBe('ML-Based Mock Interview and Skill Evaluation System');
  });
});
