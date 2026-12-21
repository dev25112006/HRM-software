import { standardDepartmentLabel } from './department-standards';

describe('standard department labels', () => {
  it('maps supported current and legacy names to the six standard choices', () => {
    expect(standardDepartmentLabel('Operations')).toBe('Operations');
    expect(standardDepartmentLabel('Finance')).toBe('Finance & Accounting');
    expect(standardDepartmentLabel('Human Resources')).toBe('Human Resources (HR)');
    expect(standardDepartmentLabel('IT')).toBe('Information Technology (IT)');
  });

  it('does not offer unsupported tenant department names for new employee assignments', () => {
    expect(standardDepartmentLabel('Demo Operations')).toBeNull();
    expect(standardDepartmentLabel('Customer Success')).toBeNull();
  });
});
