import {Component, ElementRef, inject, input, output, viewChild} from '@angular/core';
import {DatePipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {Api, ReportItem, TaskReport} from '../services/api';

function localDate(date:Date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

@Component({
  selector:'task-report',standalone:true,imports:[FormsModule,DatePipe],templateUrl:'./report.html'
})
export class ReportPanel {
  private api=inject(Api);
  private dialog=viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  userId=input.required<number>();
  personal=input(false);
  openTask=output<ReportItem>();
  report?:TaskReport;
  updates:{name:string;update?:string;error?:string}[]=[];
  start=''; end=''; preset='week'; error=''; busy=false; copied='';
  zone=Intl.DateTimeFormat().resolvedOptions().timeZone;

  setRange() {
    this.clear();
    const now=new Date();
    if(this.preset==='month'){
      this.start=localDate(new Date(now.getFullYear(),now.getMonth()-1,1));
      this.end=localDate(new Date(now.getFullYear(),now.getMonth(),0));
    } else if(this.preset==='week'){
      this.end=localDate(now);
      now.setDate(now.getDate()-(now.getDay()+6)%7);
      this.start=localDate(now);
    }
  }
  clear(){ this.report=undefined; this.updates=[]; this.error=''; this.copied=''; }
  open(){ this.preset='week'; this.setRange(); this.dialog().nativeElement.showModal(); void this.load(); }
  async load(){
    this.clear(); this.busy=true;
    try { this.report=await this.api.report(this.start,this.end,this.zone,this.userId()); }
    catch { this.error='Could not load this report. Check the dates and your access, then try again.'; }
    finally { this.busy=false; }
  }
  download(r:TaskReport){
    const url=URL.createObjectURL(new Blob([JSON.stringify(r,null,2)],{type:'application/json'}));
    const a=document.createElement('a'); a.href=url; a.download='dayfold-'+r.user.id+'-'+r.start+'-'+r.end+'.json'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async summarize(r:TaskReport){
    this.error=''; this.updates=[]; this.copied=''; this.busy=true;
    try { this.updates=await this.api.weeklyUpdate(r.start,r.end,r.zone); }
    catch(err:any){ this.error=err.error?.message || 'Could not generate the update.'; }
    finally { this.busy=false; }
  }
  async copy(text:string,name:string){
    try { await navigator.clipboard.writeText(text); this.copied=name; }
    catch { this.error='Select the update text and copy it manually.'; }
  }
}
