import {
  Body,
  Catch,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseFilters,
  UseInterceptors,
  type ArgumentsHost,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  correctDocumentSchema,
  idSchema,
  MAX_DOCUMENT_BYTES,
  uploadDocumentSchema,
  type CorrectDocument,
  type EmployeeDocument,
  type EmployeeDocumentList,
  type UploadDocument,
} from '@crewledger/contracts';
import type { Response } from 'express';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { AppError, ProblemFilter } from '../../platform/problem';
import { zod } from '../../platform/validation';
import { DocumentsService } from './documents.service';

/** The parts of a file from multer that we use. It is in memory, so the limit below matters. */
interface FormFile {
  originalname: string;
  buffer: Buffer;
}

const receiveFile = FileInterceptor('file', {
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 10, fieldSize: 1_000 },
  // Browsers send names in UTF-8. The parser would read them as Latin-1.
  defParamCharset: 'utf8',
});

/** The parser stops a file that is too large before our own code sees it. */
@Catch(PayloadTooLargeException)
class FileTooLargeFilter extends ProblemFilter {
  override catch(_error: unknown, host: ArgumentsHost) {
    const message = 'Choose a file of at most 10 MB';
    const problem = new AppError(413, 'file_too_large', message, [{ path: 'file', message }]);
    return super.catch(problem, host);
  }
}

@Controller('api/app')
@Allow('user')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('employees/:id/documents')
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<EmployeeDocumentList> {
    return this.documents.list(actor, id);
  }

  @Post('employees/:id/documents')
  @UseInterceptors(receiveFile)
  @UseFilters(FileTooLargeFilter)
  upload(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(uploadDocumentSchema)) body: UploadDocument,
    @UploadedFile() file: FormFile | undefined,
  ): Promise<EmployeeDocument> {
    if (!file) {
      const errors = [{ path: 'file', message: 'Choose a file' }];
      throw AppError.invalid('validation_failed', 'Some fields need attention', errors);
    }
    const { originalname, buffer } = file;
    return this.documents.upload(actor, id, body, { givenName: originalname, content: buffer });
  }

  /** Always as an attachment, so that nothing someone uploaded is shown as a page of ours. */
  @Get('documents/:id/download')
  async download(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { fileName, mediaType, sizeBytes, content } = await this.documents.open(actor, id);
    res.attachment(fileName);
    res.set({
      'content-type': mediaType,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    });
    return new StreamableFile(content, { length: sizeBytes });
  }

  /** Answers with nothing, because whoever puts the mark on may not see the document any more. */
  @Patch('documents/:id')
  @HttpCode(204)
  correct(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(correctDocumentSchema)) body: CorrectDocument,
  ): Promise<void> {
    return this.documents.correct(actor, id, body);
  }

  @Delete('documents/:id')
  @HttpCode(204)
  remove(@CurrentUser() actor: UserActor, @Param('id', zod(idSchema)) id: string): Promise<void> {
    return this.documents.remove(actor, id);
  }
}
