export const pad=(n:number)=>String(n).padStart(2,'0');
export const formatTime=(value:string|null)=>{ if(!value)return '--:--'; const d=new Date(value); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const formatDate=(value:string)=>{ const d=new Date(value+'T00:00:00'); return d.toLocaleDateString(undefined,{day:'2-digit',month:'short',year:'numeric'}); };
export const todayKey=()=>{const d=new Date();return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
