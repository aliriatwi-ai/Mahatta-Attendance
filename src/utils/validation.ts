// Same rule as the server, so a weak password is caught on the phone before anything is sent.
export function passwordProblem(pw: string, employeeCode = ''): string | null {
  const msg = 'The password must be 8 to 100 characters with at least one letter and one number.';
  if (pw.length < 8 || pw.length > 100) return msg;
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return msg;
  if (employeeCode && pw.toLowerCase() === employeeCode.toLowerCase()) return 'The password cannot be the same as the employee code.';
  return null;
}
