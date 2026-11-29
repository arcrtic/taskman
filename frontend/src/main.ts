import { ChangeDetectorRef, Component, ElementRef, inject, viewChild } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { ReportPanel } from "./report";
import { Activity, ReportItem, AiMode, AiResult, Api, Draft, Notification, Permission, Task, User } from '../services/api';

function emptyTask(): Draft {
  return {title: '', description: '', priority: 'medium', recurrence:null, due_date: null, status: 'pending'};
}

@Component({
  selector: 'app-root', standalone: true, imports: [FormsModule, DatePipe, ReportPanel], templateUrl: './app.html'
})
class App {
  api = inject(Api);
  private readonly themeKey = 'taskfolio.theme';
  get darkMode() {
    const theme = document.documentElement.style.colorScheme;
    return theme ? theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  toggleTheme() {
    const theme = this.darkMode ? 'light' : 'dark';
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem(this.themeKey, theme); } catch { /* Storage may be disabled. */ }
  }
  private titleInput = viewChild<ElementRef<HTMLInputElement>>('titleInput');
  private optionalFields = viewChild<ElementRef<HTMLDetailsElement>>('optionalFields');
  private editorDialog = viewChild<ElementRef<HTMLDialogElement>>('editorDialog');
  private deleteDialog = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private aiDialog = viewChild<ElementRef<HTMLDialogElement>>('aiDialog');
  private notificationTimer?: number;
  notifications: Notification[] = [];
  notificationError = '';
  inboxOpen = false;
  groups: string[] = [];
  audience = '';
  message = '';
  deleting?: Task;
  aiText = '';
  aiMode: AiMode = 'draft';
  aiScreen: 'tools' | 'compose' | 'results' = 'tools';
  readonly aiTools = {
    draft: { title: 'Draft a task', description: 'Turn a sentence into an editable task with a title, priority, and due date.', label: 'What do you need to do?', example: 'Email the revised slides to Vyas tomorrow, high priority.', action: 'Generate drafts', results: 'Your task drafts' },
    clarify: { title: 'Clarify a task', description: 'Find out what’s missing from a vague task. Answer a follow-up question to make it ready to save.', label: 'Which task needs more detail?', example: 'Send them the final version by Friday.', action: 'Check for missing details', results: 'Clarification suggestions' },
    duplicates: { title: 'Find a duplicate', description: 'Check whether a task is already on your list, even if you used different words.', label: 'What task are you about to add?', example: 'Send Vyas the updated presentation by email.', action: 'Find possible matches', results: 'Duplicate check results' }
  };
  readonly aiModes: AiMode[] = ['draft', 'clarify', 'duplicates'];
  private aiScreenTitle = viewChild<ElementRef<HTMLHeadingElement>>('aiScreenTitle');
  private aiAnswerInput = viewChild<ElementRef<HTMLTextAreaElement>>('aiAnswerInput');
  showAiScreen(screen: 'tools' | 'compose') {
    this.aiScreen = screen;
    this.changeDetector.detectChanges();
    this.aiScreenTitle()?.nativeElement.focus();
  }
  selectAiTool(mode: AiMode) {
    this.aiMode = mode;
    this.changeAiText();
    this.showAiScreen('compose');
  }
  aiQuestion = '';
  aiAnswer = '';
  aiResults: AiResult[] = [];
  aiLoading = false;
  aiError = '';
  private readonly changeDetector = inject(ChangeDetectorRef);
  private resultsHeading = viewChild<ElementRef<HTMLHeadingElement>>('resultsHeading');
  get unread() { return this.notifications.filter(item => !item.read_at).length; }
  get dueToday() { return this.tasks.filter(task => this.daysUntilDue(task) === 0); }
  readonly statuses = [
    { value: 'all', label: 'Total tasks' },
    { value: 'pending', label: 'Pending' },
    { value: 'completed', label: 'Completed' },
    { value: 'overdue', label: 'Overdue' }
  ];
  count(status: string) {
    return status === 'all' ? this.tasks.length : status === 'completed' ? this.completed
      : status === 'overdue' ? this.overdue : this.tasks.length - this.completed;
  }
  selectFilter(status: string, heading: HTMLElement) {
    this.filter = status;
    this.query = '';
    this.ownerId = null;
    heading.focus();
  }
  cancelWhenBusy(event: Event) {
    if (this.busy || this.aiLoading) event.preventDefault();
  }
  register = false;
  readonly adminPortal = window.location.pathname === '/admin/login';
  showPassword = false;
  confirmation = '';
  renamingId?: number;
  displayName = '';
  deactivatingId?: number;
  email = ''; password = ''; name = '';
  busy = false; notice = ''; error = ''; loaded = false;
  tasksUnavailable = false; usersUnavailable = false;
  tasks: Task[] = []; users: User[] = [];
  filter = 'all'; query = '';
  ownerId: number | null = null;
  ownerLabels = new Map<number, string>();
  sort = 'default';
  draft = emptyTask(); editing?: number;
  accessId?: number;
  accessLevel = 'user';
  get fullAdmin() { return this.api.session?.user.role === 'admin'; }
  get admin() { return this.fullAdmin || this.api.session?.user.portal === 'admin'; }
  get canViewTasks() { return !this.admin || this.fullAdmin || this.api.session?.user.permissions?.includes('view_tasks'); }
  get canViewUsers() { return this.fullAdmin || this.api.session?.user.permissions?.includes('view_users'); }
  editAccess(user: User) {
    this.accessId = user.id;
    this.accessLevel = user.role === 'admin' ? 'admin' : user.permissions?.length === 2 ? 'both' : user.permissions?.[0] || 'user';
    this.renamingId = undefined;
    this.deactivatingId = undefined;
  }
  saveAccess(user: User) {
    const permissions: Permission[] = this.accessLevel === 'both' ? ['view_tasks', 'view_users']
      : this.accessLevel === 'view_tasks' || this.accessLevel === 'view_users' ? [this.accessLevel] : [];
    return this.run(async () => {
      await this.api.setPrivileges(user.id, this.accessLevel === 'admin' ? 'admin' : 'user', permissions);
      this.accessId = undefined;
      await this.refresh();
      this.notice = 'Access updated for ' + user.name + '.';
    });
  }
  get otherUsers() { return this.users.filter(user => user.id !== this.api.session?.user.id); }
  ngOnInit() {
    try {
      const theme = localStorage.getItem(this.themeKey);
      if (theme === 'dark' || theme === 'light') document.documentElement.style.colorScheme = theme;
    } catch { /* Use the system preference when storage is unavailable. */ }
    if (this.api.session) void this.reload();
    this.notificationTimer = window.setInterval(() => {
      if (this.api.session && !this.admin && !this.busy) void this.refreshNotifications();
    }, 20000);
  }
  ngOnDestroy() { window.clearInterval(this.notificationTimer); }
  async refreshNotifications() {
    const session = this.api.session;
    try {
      const notifications = await this.api.notifications();
      if (this.api.session === session) {
        this.notifications = notifications;
        this.notificationError = '';
      }
    } catch {
      if (this.api.session === session) this.notificationError = 'Notifications could not be loaded.';
    }
  }
  toggleInbox() {
    this.inboxOpen = !this.inboxOpen;
    if (this.inboxOpen) void this.refreshNotifications();
  }
  markRead() {
    return this.run(async () => {
      const ids = this.notifications.filter(item => !item.read_at).map(item => item.id);
      if (ids.length) await this.api.markNotificationsRead(ids);
      await this.refreshNotifications();
    });
  }
  async loadGroups() {
    this.groups = await this.api.notificationGroups();
    if (!this.groups.includes(this.audience)) this.audience = '';
  }
  reloadGroups() {
    void this.loadGroups().catch(() => { this.error = 'Notification groups could not be loaded.'; });
  }
  sendNotification() {
    return this.run(async () => {
      const result = await this.api.sendNotification(this.message.trim(), this.audience || null);
      this.notice = 'Notification sent to ' + result.recipients + (result.recipients === 1 ? ' user.' : ' users.');
      this.message = '';
    });
  }
  openAi() {
    this.aiScreen = 'tools';
    this.aiDialog()?.nativeElement.showModal();
    this.showAiScreen('tools');
  }
  resetAiResults() { this.aiError = ''; this.aiResults = []; }
  changeAiText() {
    this.resetAiResults();
    this.aiQuestion = ''; this.aiAnswer = '';
  }
  answerQuestion(question: string) {
    this.aiMode = 'draft'; this.aiQuestion = question; this.aiAnswer = '';
    this.resetAiResults();
    this.showAiScreen('compose');
    this.aiAnswerInput()?.nativeElement.focus();
  }
  openDuplicate(id: number) {
    const task = this.tasks.find(t => t.id === id);
    if (!task) { this.aiError = 'This task is no longer in your list.'; return; }
    this.aiDialog()?.nativeElement.close();
    this.edit(task);
  }
  async compareTask() {
    if (this.aiLoading || !this.aiText.trim()) return;
    this.aiLoading = true;
    this.aiResults = [];
    this.aiError = '';
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    try {
      this.aiResults = await this.api.compareTask(this.aiText.trim(), today, this.aiMode,
        this.aiQuestion || undefined, this.aiAnswer.trim() || undefined);
      this.aiScreen = 'results';
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401) this.logout();
      this.aiError = err instanceof HttpErrorResponse ? err.error?.message || 'Comparison failed.' : 'Comparison failed.';
    } finally {
      this.aiLoading = false;
      this.changeDetector.detectChanges();
      this.resultsHeading()?.nativeElement.focus();
    }
  }
  useSuggestion(draft: Draft) {
    this.aiDialog()?.nativeElement.close();
    this.editing = undefined;
    this.draft = {...draft};
    this.openEditor();
  }
  get completed() { return this.tasks.filter(t => t.status === 'completed').length; }
  get overdue() { return this.tasks.filter(t => this.daysUntilDue(t) < 0).length; }
  get visible() {
    const matches = this.tasks.filter(t => (this.filter === 'all' || t.status === this.filter || (this.filter === 'overdue' && this.daysUntilDue(t) < 0))
      && (this.ownerId === null || t.user_id === this.ownerId)
      && t.title.toLowerCase().includes(this.query.trim().toLowerCase()));
    if (this.sort === 'due') {
      return matches.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    }
    if (this.sort === 'title') return matches.sort((a, b) => a.title.localeCompare(b.title));
    return matches;
  }
  async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true; this.error = ''; this.notice = '';
    try { await action(); }
    catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401 && this.api.session) this.logout();
      this.error = err instanceof HttpErrorResponse
        ? (err.error?.message || 'Request failed. Check your details and the API connection.')
        : err instanceof Error ? err.message : 'Request failed.';
    } finally { this.busy = false; }
  }
  async refresh() {
    this.tasksUnavailable = false;
    this.usersUnavailable = false;
    if (!this.admin) {
      [this.tasks] = await Promise.all([this.api.myTasks(), this.refreshNotifications()]);
      this.loaded = true;
      return;
    }
    const [tasks, users] = await Promise.allSettled([this.canViewTasks ? this.api.allTasks() : [], this.canViewUsers ? this.api.users() : []]);
    for (const result of [tasks, users]) {
      if (result.status === 'rejected' && result.reason instanceof HttpErrorResponse && result.reason.status === 401) {
        throw result.reason;
      }
    }
    this.tasksUnavailable = tasks.status === 'rejected';
    this.usersUnavailable = users.status === 'rejected';
    this.tasks = tasks.status === 'fulfilled' ? tasks.value : [];
    this.setUsers(users.status === 'fulfilled' ? users.value : []);
    this.loaded = true;
    if (this.fullAdmin) await this.loadGroups();
  }
  private setUsers(users: User[]) {
    const nameCounts = new Map<string, number>();
    const nameKey = (u: User) => u.name.trim().toLowerCase();
    for (const user of users) {
      const key = nameKey(user);
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    this.ownerLabels = new Map(users.map(user => [
      user.id, nameCounts.get(nameKey(user)) === 1 ? user.name : user.name + ' (' + user.email + ')'
    ]));
    if (this.ownerId !== null && !this.ownerLabels.has(this.ownerId)) this.ownerId = null;
    this.users = users;
  }
  switchAuth(form: NgForm) {
    this.register = !this.register;
    this.showPassword = false;
    this.password = '';
    this.confirmation = '';
    this.error = '';
    this.notice = '';
    form.resetForm({name: this.name, email: this.email.trim(), password: '', confirmation: ''});
  }
  signIn(form: NgForm) {
    if (form.invalid || (this.register && (!this.name.trim() || this.password !== this.confirmation))) return;
    return this.run(async () => {
      if (this.register) {
        await this.api.register(this.name.trim(), this.email.trim(), this.password);
        this.switchAuth(form);
        this.notice = 'Account created. Sign in to open your dashboard.';
      } else {
        await this.api.login(this.email.trim(), this.password, this.adminPortal ? 'admin' : 'user');
        this.showPassword = false;
        this.password = '';
        await this.refresh();
      }
      this.password = '';
    });
  }
  resetForm() {
    this.editorDialog()?.nativeElement.close();
    this.editing = undefined;
    this.draft = emptyTask();
  }
  openEditor() {
    this.error = '';
    const details = this.optionalFields()?.nativeElement;
    if (details) {
      details.open = this.editing !== undefined || !!this.draft.description ||
        !!this.draft.due_date || this.draft.priority !== 'medium';
    }
    this.editorDialog()?.nativeElement.showModal();
    requestAnimationFrame(() => this.titleInput()?.nativeElement.focus());
  }
  daysUntilDue(t: Task) {
    if (!t.due_date || t.status === 'completed') return Infinity;
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return (Date.parse(t.due_date.slice(0, 10) + 'T00:00:00Z') - today) / 86400000;
  }
  dueLabel(t: Task) {
    const days = this.daysUntilDue(t);
    if (days < 0) return Math.abs(days) + (days === -1 ? ' day overdue' : ' days overdue');
    if (days === 0) return 'Due today';
    return days === 1 ? 'Due tomorrow' : '';
  }
  private historyDialog=viewChild<ElementRef<HTMLDialogElement>>('historyDialog');
  historyRows:Activity[]=[];
  historyTitle='';
  showHistory(t:Task){
    return this.run(async()=>{
      this.historyRows=await this.api.history(t.id);
      this.historyTitle=t.title;
      this.historyDialog()?.nativeElement.showModal();
    });
  }
  followReportTask(item:ReportItem,heading?:HTMLElement) {
    const task=this.tasks.find(t=>t.id===item.id);
    if(!task){this.error='This task has changed. Reload your dashboard.';return;}
    if(!this.admin){this.edit(task);return;}
    this.ownerId=task.user_id; this.query=task.title; this.filter='all'; heading?.focus();
  }
  edit(t: Task) {
    this.editing = t.id;
    this.draft = {title:t.title, description:t.description, priority:t.priority,
      due_date:t.due_date?.slice(0,10) || null, recurrence:t.recurrence || null, status:t.status};
    this.openEditor();
  }
  save() {
    return this.run(async () => {
      await this.api.saveTask({...this.draft, title:this.draft.title.trim(), due_date:this.draft.due_date || null}, this.editing);
      this.resetForm(); await this.refresh();
    });
  }
  toggle(t: Task) {
    return this.run(async () => {
      await this.api.setTaskStatus(t.id, t.status === 'pending' ? 'completed' : 'pending');
      if (this.editing === t.id) this.draft.status = t.status === 'pending' ? 'completed' : 'pending';
      await this.refresh();
    });
  }
  remove(t: Task) {
    this.error = '';
    this.deleting = t;
    this.deleteDialog()?.nativeElement.showModal();
  }
  confirmDelete() {
    const task = this.deleting;
    if (!task) return;
    return this.run(async () => {
      await this.api.deleteTask(task.id);
      this.deleteDialog()?.nativeElement.close();
      await this.refresh();
      this.notice = 'Task deleted.';
    });
  }
  rename(u: User) {
    const name = this.displayName.trim();
    if (!name || name.length > 100) return;
    return this.run(async () => {
      await this.api.renameUser(u.id, name);
      this.renamingId = undefined;
      await this.refresh();
    });
  }
  changeAccess(user: User) {
    if (user.id === this.api.session?.user.id || typeof user.is_active !== 'boolean') return;
    if (user.is_active && this.deactivatingId !== user.id) return;
    return this.run(async () => {
      await this.api.setUserActive(user.id, !user.is_active);
      this.deactivatingId = undefined;
      await this.refresh();
    });
  }
  reload() { return this.run(() => this.refresh()); }
  logout() {
    this.accessId = undefined;
    this.renamingId = undefined; this.deactivatingId = undefined; this.displayName = '';
    this.ownerLabels.clear(); this.ownerId = null;
    this.api.logout(); this.tasks = []; this.users = []; this.loaded = false;
    this.email = ''; this.password = ''; this.name = ''; this.query = ''; this.filter = 'all';
    this.inboxOpen = false; this.notifications = []; this.notificationError = '';
    this.groups = []; this.audience = ''; this.message = ''; this.deleting = undefined;
    this.aiText = ''; this.aiResults = []; this.aiError = '';
    this.aiQuestion = ''; this.aiAnswer = ''; this.aiMode = 'draft';
    this.sort = 'default'; this.notice = ''; this.error = ''; this.resetForm();
  }
}
bootstrapApplication(App, {providers:[provideHttpClient()]}).catch(console.error);
