export type Employee = { id:string; employeeCode:string; name:string; department:string; designation:string; };
export type AttendanceStatus = 'NOT_STARTED'|'PUNCHED_IN'|'PUNCHED_OUT';
export type AttendanceRecord = { id:string; date:string; punchIn:string|null; punchOut:string|null; status:AttendanceStatus; };
export type AuthSession = { token:string; employee:Employee; rememberMe:boolean; sessionIdleMinutes?:number; };
