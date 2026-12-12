import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/auth.types';
import { ProjectsService } from './projects.service';
import { ProjectInput, ProjectPatch, TaskInput, TaskPatch, TaskQuery } from './projects.dto';
@Controller('projects') export class ProjectsController {
  constructor(private service:ProjectsService){}
  @Get('tasks') tasks(@Req() r:AuthenticatedRequest,@Query() q:TaskQuery){return this.service.tasks(r.user!,q)}
  @Get('members') members(@Req() r:AuthenticatedRequest){return this.service.members(r.user!)}
  @Get('stats') stats(@Req() r:AuthenticatedRequest){return this.service.stats(r.user!)}
  @Post('tasks') createTask(@Req() r:AuthenticatedRequest,@Body() d:TaskInput){return this.service.createTask(r.user!,d)}
  @Patch('tasks/:id') patchTask(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Body() d:TaskPatch){return this.service.patchTask(r.user!,id,d)}
  @Post('tasks/:id/comments') comment(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Body('body') body:string){return this.service.comment(r.user!,id,body)}
  @Get() list(@Req() r:AuthenticatedRequest,@Query() q:any){return this.service.list(r.user!,q)}
  @Post() create(@Req() r:AuthenticatedRequest,@Body() d:ProjectInput){return this.service.create(r.user!,d)}
  @Get(':id') get(@Req() r:AuthenticatedRequest,@Param('id') id:string){return this.service.get(r.user!,id)}
  @Patch(':id') update(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Body() d:ProjectPatch){return this.service.update(r.user!,id,d)}
  @Delete(':id') archive(@Req() r:AuthenticatedRequest,@Param('id') id:string){return this.service.archive(r.user!,id)}
}
