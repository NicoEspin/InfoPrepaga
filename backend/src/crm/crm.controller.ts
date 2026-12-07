import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CrmService } from './crm.service';
import { LeadDeletionService } from './lead-deletion.service';
import {
  AssignmentDto,
  AssignmentSettingsDto,
  PortfolioBulkDto,
  CreateTaskDto,
  EditLeadDto,
  EditTaskDto,
  LeadQueryDto,
  HistoryQueryDto,
  NoteDto,
  PageDto,
  SourceActiveDto,
  SourceDto,
  StatusDto,
  TaskQueryDto,
  UserSettingsDto,
  VersionDto,
} from './crm.dto';
import { CrmResponse } from './crm.responses';
import { ManualLeadDto } from './duplicate-review.dto';

@ApiTags('crm')
@ApiBearerAuth()
@Roles('ADMIN', 'VENDEDOR')
@Controller('crm')
export class CrmController {
  constructor(
    private readonly crm: CrmService,
    private readonly deletion: LeadDeletionService,
  ) {}

  @Get('assignment-settings')
  @Roles('ADMIN')
  @CrmResponse('assignmentSettings')
  assignmentSettings(@CurrentUser() actor: AuthenticatedUser) {
    return this.crm.assignmentSettings(actor);
  }

  @Patch('assignment-settings')
  @Roles('ADMIN')
  @CrmResponse('assignmentSettings')
  updateAssignmentSettings(
    @Body() dto: AssignmentSettingsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.updateAssignmentSettings(dto, actor);
  }

  @Get('catalogs')
  @CrmResponse('catalogs')
  catalogs(@CurrentUser() actor: AuthenticatedUser) {
    return this.crm.catalogs(actor);
  }

  @Post('sources')
  @Roles('ADMIN')
  @CrmResponse('source', false, 201)
  createSource(
    @Body() dto: SourceDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.createSource(dto, actor);
  }

  @Patch('sources/:id')
  @Roles('ADMIN')
  @CrmResponse('source')
  sourceActive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SourceActiveDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.sourceActive(id, dto.isActive, actor);
  }

  @Get('users')
  @Roles('ADMIN')
  @CrmResponse('users')
  users(@CurrentUser() actor: AuthenticatedUser) {
    return this.crm.users(actor);
  }

  @Patch('users/:id')
  @Roles('ADMIN')
  @CrmResponse('settings')
  settings(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UserSettingsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.userSettings(id, dto, actor);
  }

  @Get('leads')
  @CrmResponse('lead', true)
  leads(@Query() query: LeadQueryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.crm.leads(query, actor);
  }

  @Post('leads')
  @Roles('ADMIN')
  @CrmResponse('lead', false, 201)
  createLead(
    @Body() dto: ManualLeadDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.createLead(dto, actor);
  }

  @Patch('leads/portfolio')
  @Roles('ADMIN')
  portfolio(
    @Body() dto: PortfolioBulkDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.classifyPortfolio(dto, actor);
  }

  @Get('leads/:id')
  @CrmResponse('profile')
  profile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.profile(id, actor);
  }

  @Patch('leads/:id')
  @CrmResponse('lead')
  editLead(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditLeadDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.editLead(id, dto, actor);
  }

  @Delete('leads/:id')
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Eliminar definitivamente el lead y sus relaciones comerciales',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: { deleted: { type: 'boolean', enum: [true] } },
      required: ['deleted'],
    },
  })
  deleteLead(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VersionDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.deletion.remove(id, dto.version, actor);
  }

  @Get('leads/:id/import-appearances')
  @CrmResponse('appearances')
  @ApiOperation({
    summary:
      'Procedencias históricas paginadas; mismo alcance del lead, sin duplicar reimportaciones',
  })
  appearances(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PageDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.importAppearances(id, query, actor);
  }

  @Patch('leads/:id/status')
  @CrmResponse('lead')
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.status(id, dto, actor);
  }

  @Patch('leads/:id/assignment')
  @Roles('ADMIN')
  @CrmResponse('lead')
  @ApiOperation({
    summary: 'Reasignar y transferir tareas pendientes de forma atómica',
  })
  assignment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignmentDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.assign(id, dto, actor);
  }

  @Get('leads/:id/history')
  @CrmResponse('activity', true)
  history(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: HistoryQueryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.history(id, query, actor);
  }

  @Get('leads/:id/notes')
  @CrmResponse('noteEntry', true)
  notes(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PageDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.notes(id, query, actor);
  }

  @Post('leads/:id/notes')
  @CrmResponse('note', false, 201)
  note(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.note(id, dto.text, actor);
  }

  @Get('tasks')
  @CrmResponse('task', true)
  tasks(@Query() query: TaskQueryDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.crm.tasks(query, actor);
  }

  @Get('tasks/:id')
  @CrmResponse('task')
  task(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.task(id, actor);
  }

  @Get('tasks/:id/notes')
  @CrmResponse('taskNote', true)
  taskNotes(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PageDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.taskNotes(id, query, actor);
  }

  @Post('tasks/:id/notes')
  @CrmResponse('taskNote', false, 201)
  taskNote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.taskNote(id, dto.text, actor);
  }

  @Post('tasks')
  @CrmResponse('task', false, 201)
  createTask(
    @Body() dto: CreateTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.createTask(dto, actor);
  }

  @Patch('tasks/:id')
  @CrmResponse('task')
  editTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditTaskDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.crm.editTask(id, dto, actor);
  }
}
