import { AttendanceRecord, Employee } from '../../types';
import { todayKey } from '../../utils/dateUtils';
export const mockEmployee: Employee = {
  id: 'EMP-4321',
  employeeCode: '4321',
  name: 'it',
  department: 'Department',
  designation: 'Employee',
};

export const mockHistory:AttendanceRecord[]=[
 {id:'1',date:todayKey(),punchIn:null,punchOut:null,status:'NOT_STARTED'},
 {id:'2',date:'2026-09-25',punchIn:'2026-09-25T07:58:00',punchOut:'2026-09-25T17:05:00',status:'PUNCHED_OUT'},
 {id:'3',date:'2026-09-24',punchIn:'2026-09-24T08:02:00',punchOut:'2026-09-24T17:12:00',status:'PUNCHED_OUT'}
];
