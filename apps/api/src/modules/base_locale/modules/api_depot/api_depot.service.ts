import { HttpService } from '@nestjs/axios';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AxiosError } from 'axios';
import { of, catchError, firstValueFrom } from 'rxjs';
import * as hasha from 'hasha';

import { BaseLocale } from '@/shared/entities/base_locale.entity';
import { ConfigService } from '@nestjs/config';
import { Habilitation, Revision } from '@/lib/types/api-depot.types';

@Injectable()
export class ApiDepotService {
  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly logger: Logger,
  ) {}

  async findOneHabiliation(habilitationId: string): Promise<Habilitation> {
    const { data } = await firstValueFrom(
      this.httpService
        .get<Habilitation>(`habilitations/${habilitationId}`)
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );

    return data;
  }

  async habilitationsAreValid(habilitationIds: string[]): Promise<boolean> {
    const { data } = await firstValueFrom(
      this.httpService
        .post<boolean>(`habilitations/are-valid`, {
          ids: habilitationIds,
        })
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
    return data;
  }

  async createOneHabiliation(baseLocale: BaseLocale): Promise<Habilitation> {
    const { data: habilitation } = await firstValueFrom(
      this.httpService
        .post<Habilitation>(`communes/${baseLocale.commune}/habilitations`)
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );

    return habilitation;
  }

  async sendPinCodeHabiliation(
    habilitationId: string,
    email: string,
  ): Promise<void> {
    await firstValueFrom(
      this.httpService
        .post<void>(
          `habilitations/${habilitationId}/authentication/email/send-pin-code`,
          { email },
        )
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
  }

  async validatePinCodeHabiliation(
    habilitationId: string,
    code: string,
  ): Promise<void> {
    await firstValueFrom(
      this.httpService
        .post<any>(
          `habilitations/${habilitationId}/authentication/email/validate-pin-code`,
          { code },
        )
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
  }

  private async createRevision(
    codeCommune: string,
    balId: string,
  ): Promise<Revision> {
    const { data: revision } = await firstValueFrom(
      this.httpService
        .post<Revision>(`/communes/${codeCommune}/revisions`, {
          context: { extras: { balId } },
        })
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
    return revision;
  }

  private async uploadFileRevision(revisionId: string, balFile: string) {
    await firstValueFrom(
      this.httpService
        .put(`/revisions/${revisionId}/files/bal`, balFile, {
          headers: {
            'Content-Type': 'application/csv',
            'Content-MD5': hasha(balFile, { algorithm: 'md5' }),
          },
        })
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
  }

  private async computeRevision(revisionId: string): Promise<Revision> {
    const { data: revision } = await firstValueFrom(
      await this.httpService
        .post<Revision>(`/revisions/${revisionId}/compute`)
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
    return revision;
  }

  private async publishRevision(
    revisionId: string,
    habilitationId: string,
  ): Promise<Revision> {
    const { data: revision } = await firstValueFrom(
      await this.httpService
        .post<Revision>(`/revisions/${revisionId}/publish`, {
          habilitationId,
        })
        .pipe(
          catchError((error: AxiosError) => {
            throw error;
          }),
        ),
    );
    return revision;
  }

  public async publishNewRevision(
    codeCommune: string,
    balId: string,
    balFile: string,
    habilitationId: string,
  ) {
    const revision: Revision = await this.createRevision(codeCommune, balId);
    await this.uploadFileRevision(revision.id, balFile);
    const computedRevision: Revision = await this.computeRevision(revision.id);

    if (!computedRevision.validation.valid) {
      this.logger.warn(
        `Export BAL non valide : ${balId}`,
        ApiDepotService.name,
      );
      throw new HttpException(
        'La fichier BAL n’est pas valide. Merci de contacter le support.',
        HttpStatus.EXPECTATION_FAILED,
      );
    }
    try {
      return await this.publishRevision(computedRevision.id, habilitationId);
    } catch (error) {
      this.logger.warn(
        `Error publishRevision : ${balId} pour la commune ${codeCommune}`,
        error,
        ApiDepotService.name,
      );
      // En cas d'erreur réseau, la révision a peut-être été publiée côté api-depot
      // malgré l'échec de la réponse HTTP. On vérifie en comparant l'ID de la
      // révision courante avec celui qu'on vient de soumettre.
      let currentRevision: Revision;
      try {
        currentRevision = await this.getCurrentRevision(codeCommune);
      } catch (currentRevisionError) {
        this.logger.error(
          `Error publishRevision : getCurrentRevision a échoué, BAL ${balId} (commune ${codeCommune}) potentiellement en conflit avec elle-même (révision soumise ${computedRevision.id})`,
          currentRevisionError,
          ApiDepotService.name,
        );
        throw error;
      }
      this.logger.warn(
        `Error publishRevision : currentRevision ${JSON.stringify(
          currentRevision,
        )}`,
        ApiDepotService.name,
      );
      if (currentRevision?.id === computedRevision.id) {
        return currentRevision;
      }
      throw error;
    }
  }

  public async getCurrentRevision(codeCommune: string): Promise<Revision> {
    const { data: revision } = await firstValueFrom(
      await this.httpService
        .get<Revision>(`/communes/${codeCommune}/current-revision`)
        .pipe(
          catchError((error: AxiosError) => {
            if (error.response && error.response.status === 404) {
              return of({ data: null });
            }
            throw error;
          }),
        ),
    );

    return revision;
  }

  public async getCurrentRevisions(
    publishedSince: Date = new Date('1970-01-01'),
  ): Promise<Revision[]> {
    const { data: revisions } = await firstValueFrom(
      await this.httpService
        .get<Revision[]>(
          `/current-revisions?publishedSince=${publishedSince.toISOString()}`,
        )
        .pipe(
          catchError((error: AxiosError) => {
            if (error.response && error.response.status === 404) {
              return of({ data: null });
            }
            throw error;
          }),
        ),
    );

    return revisions;
  }

  public async downloadCurrentRevisionFile(
    codeCommune: string,
  ): Promise<Buffer> {
    const apiDepotUrl = this.configService.get<string>('API_DEPOT_URL');
    const currentRevisionUrl = `${apiDepotUrl}/communes/${codeCommune}/current-revision/files/bal/download`;

    const response = await this.httpService.axiosRef({
      url: currentRevisionUrl,
      method: 'GET',
      responseType: 'arraybuffer',
    });

    return response.data;
  }
}
