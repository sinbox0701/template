/* eslint-disable no-console -- CLI 도구: 진행 상황을 표준 출력으로 보고한다 */
import * as fs from 'fs';
import * as path from 'path';

interface ErrorCode {
  key: string;
  code: string;
  defaultMessage: string;
  httpStatus: number;
  domain: string;
}

interface ErrorCodeCollection {
  generatedAt: string;
  totalCount: number;
  errors: ErrorCode[];
  changes?: {
    added: number;
    removed: number;
    modified: number;
    previousTotal: number;
  };
}

/**
 * 디렉토리를 재귀적으로 탐색하여 파일 찾기
 */
function findFilesRecursively(dir: string, pattern: RegExp): string[] {
  const results: string[] = [];

  if (!fs.existsSync(dir)) {
    return results;
  }

  const files = fs.readdirSync(dir, { withFileTypes: true });

  for (const file of files) {
    const fullPath = path.join(dir, file.name);

    if (file.isDirectory()) {
      if (file.name === 'node_modules') continue;
      results.push(...findFilesRecursively(fullPath, pattern));
    } else if (file.isFile() && pattern.test(fullPath)) {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * exception 파일에서 에러 코드를 추출하는 함수
 */
function extractErrorCodesFromFile(filePath: string): ErrorCode[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const errors: ErrorCode[] = [];

  // 도메인 이름 추출 (파일 경로에서)
  const pathParts = filePath.split(path.sep);
  const moduleIndex = pathParts.indexOf('modules');
  const domain = moduleIndex >= 0 ? pathParts.slice(moduleIndex + 1, -1).join('/') : 'unknown';

  // export const XXX_EXCEPTIONS = { 패턴 찾기
  const exceptionObjectMatch = content.match(/export\s+const\s+(\w+_EXCEPTIONS)\s*=\s*\{/);
  if (!exceptionObjectMatch) {
    console.warn(`⚠️  No exception object found in ${filePath}`);
    return errors;
  }

  // 각 에러 정의 파싱
  // 패턴: KEY: (params) => new HttpException('CODE', message, HttpStatus.XXX)
  const errorPattern =
    /(\w+):\s*\([^)]*\)\s*=>\s*new\s+HttpException\(\s*['"]([^'"]+)['"]\s*,\s*([^,]+),\s*HttpStatus\.(\w+)/g;

  let match;
  while ((match = errorPattern.exec(content)) !== null) {
    const [, key, code, messageExpr, httpStatusName] = match;

    // 기본 메시지 추출 (간단한 문자열 리터럴만)
    let defaultMessage = '';
    const simpleStringMatch = messageExpr.match(/['"`]([^'"`]+)['"`]/);
    if (simpleStringMatch) {
      defaultMessage = simpleStringMatch[1];
    } else {
      // 템플릿 리터럴이나 복잡한 표현식인 경우
      defaultMessage = messageExpr.trim();
    }

    // HTTP 상태 코드 매핑
    const statusMap: Record<string, number> = {
      OK: 200,
      CREATED: 201,
      NO_CONTENT: 204,
      BAD_REQUEST: 400,
      UNAUTHORIZED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      CONFLICT: 409,
      UNPROCESSABLE_ENTITY: 422,
      TOO_MANY_REQUESTS: 429,
      INTERNAL_SERVER_ERROR: 500,
      BAD_GATEWAY: 502,
      SERVICE_UNAVAILABLE: 503,
    };

    errors.push({
      key,
      code,
      defaultMessage,
      httpStatus: statusMap[httpStatusName] || 500,
      domain,
    });
  }

  return errors;
}

/**
 * src/modules 하위의 모든 exception 파일을 찾아서 에러 코드 추출
 */
function extractAllErrorCodes(): ErrorCodeCollection {
  const modulesPath = path.join(process.cwd(), 'src/modules');

  // exception(s) 폴더의 .ts 파일 찾기 (spec, test 파일 제외)
  const allFiles = findFilesRecursively(modulesPath, /\.ts$/);
  const exceptionFiles = allFiles.filter((file) => {
    const hasExceptionDir = file.includes('/exception/') || file.includes('/exceptions/');
    const isNotTest = !file.endsWith('.spec.ts') && !file.endsWith('.test.ts');
    return hasExceptionDir && isNotTest;
  });

  console.log(`📁 Found ${exceptionFiles.length} exception files\n`);

  const allErrors: ErrorCode[] = [];

  for (const file of exceptionFiles) {
    console.log(`🔍 Processing: ${file.replace(process.cwd(), '')}`);
    const errors = extractErrorCodesFromFile(file);
    console.log(`   ✓ Extracted ${errors.length} error codes\n`);
    allErrors.push(...errors);
  }

  return {
    generatedAt: new Date().toISOString(),
    totalCount: allErrors.length,
    errors: allErrors.sort((a, b) => {
      // 도메인별, HTTP 상태 코드별, 코드별로 정렬
      if (a.domain !== b.domain) return a.domain.localeCompare(b.domain);
      if (a.httpStatus !== b.httpStatus) return a.httpStatus - b.httpStatus;
      return a.code.localeCompare(b.code);
    }),
  };
}

/**
 * 두 에러 코드가 동일한지 비교
 */
function isSameError(a: ErrorCode, b: ErrorCode): boolean {
  return a.code === b.code && a.key === b.key && a.domain === b.domain;
}

/**
 * 에러 코드의 내용이 변경되었는지 확인
 */
function isModified(a: ErrorCode, b: ErrorCode): boolean {
  return a.defaultMessage !== b.defaultMessage || a.httpStatus !== b.httpStatus;
}

/**
 * 기존 파일과 비교하여 변경 사항 계산
 */
function calculateChanges(oldErrors: ErrorCode[], newErrors: ErrorCode[]) {
  const added: ErrorCode[] = [];
  const removed: ErrorCode[] = [];
  const modified: Array<{ old: ErrorCode; new: ErrorCode }> = [];

  // 추가된 에러 찾기
  for (const newError of newErrors) {
    const found = oldErrors.find((old) => isSameError(old, newError));
    if (!found) {
      added.push(newError);
    } else if (isModified(found, newError)) {
      modified.push({ old: found, new: newError });
    }
  }

  // 제거된 에러 찾기
  for (const oldError of oldErrors) {
    const found = newErrors.find((newErr) => isSameError(newErr, oldError));
    if (!found) {
      removed.push(oldError);
    }
  }

  return { added, removed, modified };
}

/**
 * 메인 실행 함수
 */
function main() {
  console.log('🚀 Starting error code extraction...\n');

  const outputPath = path.join(process.cwd(), 'error-codes.json');

  // 기존 파일 읽기
  let oldCollection: ErrorCodeCollection | null = null;
  if (fs.existsSync(outputPath)) {
    try {
      const oldContent = fs.readFileSync(outputPath, 'utf-8');
      oldCollection = JSON.parse(oldContent);
      console.log(`📄 Found existing file with ${oldCollection?.totalCount || 0} error codes\n`);
    } catch {
      console.warn('⚠️  Failed to parse existing file, will create new one\n');
    }
  }

  const newCollection = extractAllErrorCodes();

  // 변경 사항 계산
  if (oldCollection) {
    const changes = calculateChanges(oldCollection.errors, newCollection.errors);

    newCollection.changes = {
      added: changes.added.length,
      removed: changes.removed.length,
      modified: changes.modified.length,
      previousTotal: oldCollection.totalCount,
    };

    console.log('📊 Changes detected:');
    console.log(`   ✨ Added: ${changes.added.length}`);
    console.log(`   🗑️  Removed: ${changes.removed.length}`);
    console.log(`   ✏️  Modified: ${changes.modified.length}`);
    console.log(`   📈 Total: ${oldCollection.totalCount} → ${newCollection.totalCount}\n`);

    if (changes.added.length > 0) {
      console.log('✨ Added errors:');
      changes.added.forEach((err) => {
        console.log(`   + [${err.code}] ${err.key} (${err.domain})`);
      });
      console.log();
    }

    if (changes.removed.length > 0) {
      console.log('🗑️  Removed errors:');
      changes.removed.forEach((err) => {
        console.log(`   - [${err.code}] ${err.key} (${err.domain})`);
      });
      console.log();
    }

    if (changes.modified.length > 0) {
      console.log('✏️  Modified errors:');
      changes.modified.forEach(({ old, new: newErr }) => {
        console.log(`   ~ [${newErr.code}] ${newErr.key}`);
        if (old.defaultMessage !== newErr.defaultMessage) {
          console.log(`     Message: "${old.defaultMessage}" → "${newErr.defaultMessage}"`);
        }
        if (old.httpStatus !== newErr.httpStatus) {
          console.log(`     Status: ${old.httpStatus} → ${newErr.httpStatus}`);
        }
      });
      console.log();
    }
  }

  // JSON 파일로 저장
  fs.writeFileSync(outputPath, JSON.stringify(newCollection, null, 2), 'utf-8');

  console.log('✅ Extraction complete!');
  console.log(`📊 Total error codes: ${newCollection.totalCount}`);
  console.log(`💾 Output file: ${outputPath}\n`);

  // 도메인별 통계 출력
  const domainStats = newCollection.errors.reduce(
    (acc, error) => {
      acc[error.domain] = (acc[error.domain] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  console.log('📈 Error codes by domain:');
  Object.entries(domainStats)
    .sort(([, a], [, b]) => b - a)
    .forEach(([domain, count]) => {
      console.log(`   ${domain}: ${count}`);
    });
}

main();
