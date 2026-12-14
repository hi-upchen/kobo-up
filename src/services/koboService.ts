import { APP_CONSTANTS } from '../constants/appConstants'
import type { IBook, INote, IHighlight, IBookHighlightNAnnotation, IBookChapter } from '../types/kobo'
import {
  DEMO_DATABASE_PATH,
  DEMO_MARKUP_BOOKMARK_ID,
  DEMO_MARKUP_SVG_PATH,
  DEMO_MARKUP_JPG_PATH
} from '../constants/demoConstants'
import type { MarkupFile } from './markupService'
import { ErrorService } from './errorService'
import { reportLayoutError } from '../utils/reportLayoutError'
import {
  connKoboDB,
  checkIsKoboDB,
  getDbVersion,
  getBookList,
  getHighlightNAnnotationList,
  getBook,
  getChaptersWithNotes
} from '../models/KoboDB'
import type { Database } from 'sql.js'

export class KoboService {
  private static database: Database | null = null

  /**
   * One-shot gate backing the `kobodb_loaded` analytics event: tracks
   * whether a database load has already been reported this session. Reset
   * by `clearStoredData()` so re-uploading after "Clear Saved Kobo DB"
   * counts as a fresh transition.
   */
  private static hasFiredLoadedEvent = false

  /** sessionStorage key that lets the once-per-session gate survive a full reload. */
  private static readonly LOADED_EVENT_SESSION_KEY = 'kobo_loaded_event_fired'

  private static readSessionLoadedFlag(): boolean {
    try {
      return window.sessionStorage.getItem(this.LOADED_EVENT_SESSION_KEY) === '1'
    } catch {
      return false
    }
  }

  private static writeSessionLoadedFlag(fired: boolean): void {
    try {
      if (fired) {
        window.sessionStorage.setItem(this.LOADED_EVENT_SESSION_KEY, '1')
      } else {
        window.sessionStorage.removeItem(this.LOADED_EVENT_SESSION_KEY)
      }
    } catch {
      // Storage is blocked (private mode). The in-memory gate still works.
    }
  }

  /**
   * Check if the provided file is a valid Kobo database file
   */
  static isValidKoboDatabase(file: File): boolean {
    const extension = this.getFileExtension(file.name)
    const hasValidExtension = APP_CONSTANTS.SUPPORTED_DB_EXTENSIONS.includes(extension as '.sqlite' | '.db')
    const hasValidSize = this.validateFileSize(file)
    
    return hasValidExtension && hasValidSize
  }

  /**
   * Extract file extension from filename
   */
  static getFileExtension(filename: string): string {
    if (!filename || filename.length === 0) return ''
    
    const lastDotIndex = filename.lastIndexOf('.')
    if (lastDotIndex === -1) return ''
    
    return filename.substring(lastDotIndex)
  }

  /**
   * Validate file size is within acceptable limits
   */
  static validateFileSize(file: File): boolean {
    return file.size <= APP_CONSTANTS.MAX_FILE_SIZE
  }

  /**
   * Initialize database from uploaded file
   */
  static async initializeDatabase(file: File): Promise<void> {
    const extension = this.getFileExtension(file.name)
    const hasValidExtension = APP_CONSTANTS.SUPPORTED_DB_EXTENSIONS.includes(extension as '.sqlite' | '.db')
    if (!hasValidExtension) {
      throw ErrorService.handleFileError(
        `Unsupported file type "${extension || '(none)'}". Please upload a .sqlite or .db file from your Kobo device.`
      )
    }

    if (!this.validateFileSize(file)) {
      const sizeMB = Math.round(file.size / (1024 * 1024))
      const limitMB = Math.round(APP_CONSTANTS.MAX_FILE_SIZE / (1024 * 1024))
      throw ErrorService.handleFileError(
        `File size (${sizeMB}MB) exceeds the ${limitMB}MB limit.`
      )
    }

    try {
      // Initialize database connection using existing KoboDB functions
      const db = await connKoboDB(file)

      // Validate it's actually a Kobo database
      const isKoboDb = await checkIsKoboDB(db)
      if (!isKoboDb) {
        // A Kobo database with a version but no main tables means the layout changed.
        // Other SQLite files have no DbVersion table and are not reported.
        const dbVersion = getDbVersion(db)
        if (dbVersion !== null) {
          reportLayoutError('initialization', `content or Bookmark table missing, DbVersion ${dbVersion}`)
        }
        throw ErrorService.handleFileError(
          'This file does not contain a valid Kobo database structure. Please upload the KoboReader.sqlite file from your Kobo device.'
        )
      }

      // Swap in the freshly parsed database, closing whatever was
      // previously loaded (e.g. from an earlier session) so its WASM
      // memory is freed instead of leaking.
      this.setDatabase(db)

      // Store database data using the original IndexedDB approach
      // Convert File to ArrayBuffer and store in IndexedDB
      const arrayBuffer = await file.arrayBuffer()
      await this.saveToIndexedDB(arrayBuffer)

      // Every successful load defaults to "not demo data" — the demo
      // loader (see `handleDatabaseSelect` with `method: 'demo'` in the
      // landing page) re-marks it right after this call returns. This
      // means a real upload that replaces a previously loaded demo
      // database correctly clears the flag without any extra plumbing.
      this.clearDemoFlag()

    } catch (error) {
      // Re-throw KoboErrors as-is to preserve specific messages
      if (ErrorService.isKoboError(error as Error)) {
        throw error
      }
      throw ErrorService.handleDatabaseError(error as Error, 'initialization')
    }
  }

  /**
   * Initialize database from stored IndexedDB data, reusing the in-memory
   * parsed instance across navigations within the same browser session.
   *
   * `/books` and `/book/[contentId]/notes` both call this on every mount to
   * make sure a database is available. Previously this unconditionally
   * re-read the full SQLite blob from IndexedDB and re-parsed it with
   * sql.js/WASM every single time — including immediately after a fresh
   * upload navigates to `/books`, and again on every later visit back to
   * `/books` in the same session. For a large Kobo library that WASM parse
   * is the single most expensive operation the app performs client-side.
   *
   * Since `this.database` already lives for the lifetime of the page's JS
   * execution context (it only resets on a full page reload, or when
   * explicitly cleared/replaced — see `clearStoredData()` and
   * `setDatabase()`), it is safe to treat a non-null value as "already
   * loaded this session" and skip the IndexedDB read and parse entirely.
   *
   * @returns Resolves once a database is available in memory — either the
   *   cached instance from an earlier call, or a freshly parsed one.
   * @throws {KoboError} If no stored data exists or parsing fails.
   */
  static async initializeFromStoredData(): Promise<void> {
    if (this.database) {
      // Already parsed this session; reuse it instead of re-reading and
      // re-parsing the same SQLite file.
      return
    }

    try {
      const storedArrayBuffer = await this.getFromIndexedDB()
      if (!storedArrayBuffer) {
        throw ErrorService.handleDatabaseError(
          new Error('No stored database found'),
          'loading'
        )
      }

      // Create a File object from the ArrayBuffer
      const blob = new Blob([storedArrayBuffer], { type: 'application/x-sqlite3' })
      const file = new File([blob], 'KoboReader.sqlite', { type: 'application/x-sqlite3' })

      // Initialize database
      const db = await connKoboDB(file)

      this.setDatabase(db)

    } catch (error) {
      throw ErrorService.handleDatabaseError(error as Error, 'loading')
    }
  }

  /**
   * Load all books with their note/highlight counts
   */
  static async loadBooksWithNotes(): Promise<IBook[]> {
    try {
      if (!this.database) {
        throw new Error('Database not initialized')
      }

      // Get books from the existing KoboDB function
      const rawBooks = await getBookList(this.database)
      
      // Transform to match our IBook interface and add note/highlight counts
      const booksWithCounts: IBook[] = []
      
      for (const book of rawBooks) {
        try {
          // Get highlights and notes for this book
          const highlightsAndNotes = await getHighlightNAnnotationList(this.database, book.contentId)
          
          // Separate highlights from notes
          const markups = highlightsAndNotes.filter(item => item.type === 'markup')
          const textItems = highlightsAndNotes.filter(item => item.type !== 'markup')
          const highlights = textItems.filter(item => item.annotation === null || item.annotation === '')
          const notes = textItems.filter(item => item.annotation !== null && item.annotation !== '')
          
          // Transform book to our interface
          const transformedBook: IBook = {
            contentId: book.contentId,
            title: book.bookTitle || 'Untitled',
            subtitle: book.subtitle || undefined,
            author: book.author || undefined,
            isbn: book.isbn || undefined,
            dateCreated: book.releaseDate || undefined,
            lastRead: book.lastRead || undefined,
            totalHighlights: highlights.length + markups.length,
            totalNotes: notes.length,
            totalHandwriting: markups.length
          }
          
          booksWithCounts.push(transformedBook)
        } catch (error) {
          // Log error but continue with other books
          console.warn(`Failed to load notes for book ${book.contentId}:`, error)
          
          // Add book without counts
          booksWithCounts.push({
            contentId: book.contentId,
            title: book.bookTitle || 'Untitled',
            subtitle: book.subtitle || undefined,
            author: book.author || undefined,
            isbn: book.isbn || undefined,
            dateCreated: book.releaseDate || undefined,
            lastRead: book.lastRead || undefined,
            totalHighlights: 0,
            totalNotes: 0
          })
        }
      }

      // Sort books by 2 groups: 
      // 1. Books with notes >= 1, sorted by lastRead desc
      // 2. Books with notes = 0, sorted by lastRead desc
      return booksWithCounts.sort((a, b) => {
        const aTotalNotes = (a.totalNotes ?? 0) + (a.totalHighlights ?? 0)
        const bTotalNotes = (b.totalNotes ?? 0) + (b.totalHighlights ?? 0)
        
        // First, separate by groups: books with notes vs books without notes
        if (aTotalNotes >= 1 && bTotalNotes === 0) return -1  // a (with notes) comes first
        if (aTotalNotes === 0 && bTotalNotes >= 1) return 1   // b (with notes) comes first
        
        // Within the same group, sort by lastRead desc (most recent first)
        const aLastRead = a.lastRead ? new Date(a.lastRead).getTime() : 0
        const bLastRead = b.lastRead ? new Date(b.lastRead).getTime() : 0
        
        return bLastRead - aLastRead  // Descending order (most recent first)
      })

    } catch (error) {
      throw ErrorService.handleDatabaseError(error as Error, 'book loading')
    }
  }

  /**
   * Load notes for a specific book
   */
  static async loadBookNotes(contentId: string): Promise<INote[]> {
    try {
      if (!this.database) {
        throw new Error('Database not initialized')
      }

      const highlightsAndNotes = await getHighlightNAnnotationList(this.database, contentId)
      
      // Filter and transform notes (items with annotations)
      const notes: INote[] = highlightsAndNotes
        .filter(item => item.annotation !== null && item.annotation !== '')
        .map(item => ({
          id: item.bookmarkId,
          contentId: item.contentId,
          text: item.text,
          annotation: item.annotation || undefined,
          chapterProgress: item.chapterProgress,
          dateCreated: item.dateCreated,
          extraData: JSON.stringify({
            startContainerPath: item.startContainerPath,
            startOffset: item.startOffset,
            volumeId: item.volumeId,
            type: item.type
          })
        }))

      return notes

    } catch (error) {
      throw ErrorService.handleDatabaseError(error as Error, 'note loading')
    }
  }

  /**
   * Load highlights for a specific book
   */
  static async loadBookHighlights(contentId: string): Promise<IHighlight[]> {
    try {
      if (!this.database) {
        throw new Error('Database not initialized')
      }

      const highlightsAndNotes = await getHighlightNAnnotationList(this.database, contentId)
      
      // Filter and transform highlights (items without annotations)
      const highlights: IHighlight[] = highlightsAndNotes
        .filter(item => item.annotation === null || item.annotation === '')
        .map(item => ({
          id: item.bookmarkId,
          contentId: item.contentId,
          text: item.text,
          chapterProgress: item.chapterProgress,
          dateCreated: item.dateCreated,
          extraData: JSON.stringify({
            startContainerPath: item.startContainerPath,
            startOffset: item.startOffset,
            volumeId: item.volumeId,
            type: item.type
          })
        }))

      return highlights

    } catch (error) {
      throw ErrorService.handleDatabaseError(error as Error, 'highlight loading')
    }
  }

  /**
   * Get the current database instance
   */
  static getDatabase(): Database | null {
    return this.database
  }

  /**
   * Close the database connection
   */
  static closeDatabase(): void {
    this.setDatabase(null)
  }

  /**
   * Replaces the in-memory database instance, closing whatever was
   * previously assigned first (unless it's the exact same instance already
   * in place). This is the single place allowed to call `db.close()` or
   * assign `this.database`, so the cache can never end up double-closing
   * the same instance — the same bug class fixed in `hasStoredData()`
   * (commit 75196db), where a single WASM database could receive `close()`
   * twice from two different code paths racing to finish.
   *
   * @param db - The database to make active, or `null` to clear the cache
   *   (used by `closeDatabase()` / `clearStoredData()`).
   */
  private static setDatabase(db: Database | null): void {
    if (this.database && this.database !== db) {
      this.database.close()
    }
    this.database = db
  }

  /**
   * Save database to IndexedDB
   */
  private static async saveToIndexedDB(arrayBuffer: ArrayBuffer): Promise<void> {
    return new Promise((resolve, reject) => {
      const dbRequest = indexedDB.open('KoboDB', 1)
      
      dbRequest.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains('database')) {
          db.createObjectStore('database')
        }
      }
      
      dbRequest.onsuccess = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        const transaction = db.transaction(['database'], 'readwrite')
        const store = transaction.objectStore('database')
        
        store.put(arrayBuffer, 'koboDatabase')
        
        transaction.oncomplete = () => {
          db.close()
          resolve()
        }
        
        transaction.onerror = () => {
          db.close()
          reject(new Error('Failed to save database to IndexedDB'))
        }
      }
      
      dbRequest.onerror = () => {
        reject(new Error('Failed to open IndexedDB'))
      }
    })
  }

  /**
   * Get database from IndexedDB
   */
  private static async getFromIndexedDB(): Promise<ArrayBuffer | null> {
    return new Promise((resolve, reject) => {
      const dbRequest = indexedDB.open('KoboDB', 1)
      
      dbRequest.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains('database')) {
          db.createObjectStore('database')
        }
      }
      
      dbRequest.onsuccess = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        const transaction = db.transaction(['database'], 'readonly')
        const store = transaction.objectStore('database')
        const getRequest = store.get('koboDatabase')
        
        getRequest.onsuccess = () => {
          db.close()
          resolve(getRequest.result || null)
        }
        
        getRequest.onerror = () => {
          db.close()
          reject(new Error('Failed to read database from IndexedDB'))
        }
      }
      
      dbRequest.onerror = () => {
        reject(new Error('Failed to open IndexedDB'))
      }
    })
  }

  /**
   * Check if there's stored database data in IndexedDB.
   * Uses count() to avoid loading the full SQLite blob into memory.
   */
  static async hasStoredData(): Promise<boolean> {
    if (typeof indexedDB === 'undefined') return false
    return new Promise((resolve) => {
      const dbRequest = indexedDB.open('KoboDB', 1)
      dbRequest.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains('database')) {
          db.createObjectStore('database')
        }
      }
      dbRequest.onsuccess = (event) => {
        const db = (event.target as IDBOpenDBRequest).result
        let settled = false
        const finish = (result: boolean) => {
          if (settled) return
          settled = true
          db.close()
          resolve(result)
        }
        const transaction = db.transaction(['database'], 'readonly')
        const store = transaction.objectStore('database')
        const countRequest = store.count('koboDatabase')
        countRequest.onsuccess = () => finish(countRequest.result > 0)
        countRequest.onerror = () => finish(false)
        transaction.onabort = () => finish(false)
      }
      dbRequest.onerror = () => resolve(false)
    })
  }

  /**
   * Clear all stored database data from IndexedDB
   */
  static async clearStoredData(): Promise<void> {
    try {
      // Close database if open
      this.closeDatabase()

      // Reset the kobodb_loaded gate so a subsequent upload is tracked as a
      // new session transition instead of being silently skipped.
      this.hasFiredLoadedEvent = false
      this.writeSessionLoadedFlag(false)

      // A cleared library is no longer demo data by definition.
      this.clearDemoFlag()

      // Clear IndexedDB
      if (typeof indexedDB !== 'undefined') {
        await indexedDB.deleteDatabase('KoboDB')

        // Also clear markup files
        const { clearMarkupFiles } = await import('@/services/markupService')
        await clearMarkupFiles()
      }
    } catch (error) {
      console.warn('Failed to clear stored data:', error)
    }
  }

  /**
   * localStorage key backing the demo-data marker. A plain flag (rather than
   * storing it alongside the IndexedDB blob) keeps the demo/real distinction
   * independent of the database bytes themselves — the loaded database is a
   * completely ordinary Kobo database either way, so nothing about the data
   * itself distinguishes it.
   */
  private static readonly DEMO_FLAG_STORAGE_KEY = 'koboUp:isDemoData'

  /**
   * Fetches the sanitized sample Kobo database shipped at
   * `public/demo/KoboReader-demo.sqlite` and wraps it as a `File`, so callers
   * can hand it to `initializeDatabase()` — the exact same load path a real
   * uploaded file takes (extension/size validation, sql.js parsing,
   * IndexedDB storage).
   *
   * @returns A `File` containing the sanitized demo database.
   * @throws {KoboError} If the demo file can't be fetched (e.g. offline, deploy misconfiguration).
   */
  static async fetchDemoFile(): Promise<File> {
    let response: Response
    try {
      response = await fetch(DEMO_DATABASE_PATH)
    } catch (error) {
      throw ErrorService.handleFileError(
        'Could not load the sample library. Please check your connection and try again.',
        { originalError: (error as Error).message }
      )
    }

    if (!response.ok) {
      throw ErrorService.handleFileError(
        `Could not load the sample library (server returned ${response.status}).`
      )
    }

    const blob = await response.blob()
    return new File([blob], 'KoboReader-demo.sqlite', { type: 'application/x-sqlite3' })
  }

  /**
   * Fetches the demo's handwritten-annotation assets — the transparent stroke
   * overlay (SVG) and the page background it was drawn over (JPG) — shipped
   * under `public/demo/markups/`, and returns them shaped as a `MarkupFile`
   * ready to hand to `saveMarkupFiles()`. This is what lets the sample library
   * actually demonstrate the handwriting feature: the returned `bookmarkId`
   * matches the `Type='markup'` row in the demo database, so the notes page
   * pairs them up and renders them through `MarkupViewer`.
   *
   * @returns A single-element array with the demo markup's paired SVG/JPG buffers.
   * @throws {KoboError} If either asset can't be fetched (e.g. offline, deploy misconfiguration).
   */
  static async fetchDemoMarkupFiles(): Promise<MarkupFile[]> {
    let svgResponse: Response
    let jpgResponse: Response
    try {
      ;[svgResponse, jpgResponse] = await Promise.all([
        fetch(DEMO_MARKUP_SVG_PATH),
        fetch(DEMO_MARKUP_JPG_PATH)
      ])
    } catch (error) {
      throw ErrorService.handleFileError(
        'Could not load the sample handwriting annotation.',
        { originalError: (error as Error).message }
      )
    }

    if (!svgResponse.ok || !jpgResponse.ok) {
      throw ErrorService.handleFileError(
        `Could not load the sample handwriting annotation (server returned ${svgResponse.status}/${jpgResponse.status}).`
      )
    }

    const [svg, jpg] = await Promise.all([
      svgResponse.arrayBuffer(),
      jpgResponse.arrayBuffer()
    ])

    return [{ bookmarkId: DEMO_MARKUP_BOOKMARK_ID, svg, jpg }]
  }

  /**
   * Marks the currently loaded database as the sanitized demo library, so
   * `/books` can show the "you're browsing the sample library" banner. Only
   * meaningful right after a successful `fetchDemoFile()` + `initializeDatabase()`
   * pair — see the landing page's `handleTryDemo`.
   */
  static markAsDemoData(): void {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(this.DEMO_FLAG_STORAGE_KEY, 'true')
  }

  /**
   * Reports whether the currently stored database is the sanitized demo
   * library rather than a real uploaded Kobo database.
   *
   * @returns True if the demo flag is set.
   */
  static isDemoData(): boolean {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(this.DEMO_FLAG_STORAGE_KEY) === 'true'
  }

  /**
   * Clears the demo-data marker. Called on every successful `initializeDatabase()`
   * (so a real upload always starts from "not demo") and from `clearStoredData()`.
   */
  private static clearDemoFlag(): void {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(this.DEMO_FLAG_STORAGE_KEY)
  }

  /**
   * Convert Uint8Array to base64 string efficiently (handles large files)
   */
  private static arrayBufferToBase64(uint8Array: Uint8Array): string {
    let binary = ''
    const chunkSize = 8192 // Process in 8KB chunks to avoid stack overflow
    
    for (let i = 0; i < uint8Array.length; i += chunkSize) {
      const chunk = uint8Array.slice(i, i + chunkSize)
      binary += String.fromCharCode.apply(null, Array.from(chunk))
    }
    
    return btoa(binary)
  }

  /**
   * Check if database is initialized
   */
  static isDatabaseInitialized(): boolean {
    return this.database !== null
  }

  /**
   * Returns the number of books in the currently initialized database, for
   * cheap inclusion in analytics events. Runs the same single-query
   * `getBookList` lookup the books page already performs — unlike
   * `loadBooksWithNotes`, it does not loop through each book to fetch its
   * highlights/notes, so it stays inexpensive enough to call from an event
   * handler without adding a real extra cost.
   *
   * @returns Book count, or null if the database is not initialized or the query fails.
   */
  static async getBookCount(): Promise<number | null> {
    if (!this.database) return null
    try {
      const books = await getBookList(this.database)
      return books.length
    } catch (error) {
      ErrorService.handleDatabaseError(error as Error, 'book loading')
      return null
    }
  }

  /**
   * Reports whether this call is the first successful database load in the
   * current browser session — the "no usable DB" to "usable DB" transition
   * that the `kobodb_loaded` analytics event is meant to capture — and
   * marks that transition as consumed.
   *
   * Both the landing page's fresh-selection flow and the returning-user
   * "load from storage" flow on `/books` and `/book/:id/notes` call this
   * before firing the event, so it fires exactly once per session even
   * though those pages independently re-touch the database on every mount.
   * The gate resets in `clearStoredData()`, so re-uploading a database after
   * clearing counts as a new transition.
   *
   * The flag is also saved in sessionStorage, so a full page refresh in the
   * same tab session does not count again. A blocked sessionStorage falls
   * back to the in-memory flag.
   *
   * @returns True on the first call this session; false on every subsequent
   *   call until `clearStoredData()` runs.
   */
  static consumeLoadedTransition(): boolean {
    if (this.hasFiredLoadedEvent) return false
    this.hasFiredLoadedEvent = true
    if (typeof window === 'undefined') return true
    if (this.readSessionLoadedFlag()) return false
    this.writeSessionLoadedFlag(true)
    return true
  }

  /**
   * Load single book details by contentId
   */
  static async loadBookDetails(contentId: string): Promise<IBook | null> {
    if (!this.database) {
      throw new Error('Database not initialized')
    }

    try {
      const book = await getBook(this.database, contentId)
      return book || null
    } catch (error) {
      ErrorService.handleDatabaseError(error as Error, 'book loading')
      return null
    }
  }

  /**
   * Load book annotations (highlights and notes) by contentId
   */
  static async loadBookAnnotations(contentId: string): Promise<IBookHighlightNAnnotation[]> {
    if (!this.database) {
      throw new Error('Database not initialized')
    }

    try {
      const annotations = await getHighlightNAnnotationList(this.database, contentId)
      return annotations || []
    } catch (error) {
      ErrorService.handleDatabaseError(error as Error, 'highlight loading')
      return []
    }
  }

  /**
   * Load book chapters with notes by contentId
   */
  static async loadBookChaptersWithNotes(contentId: string): Promise<IBookChapter[]> {
    if (!this.database) {
      throw new Error('Database not initialized')
    }

    try {
      const chapters = await getChaptersWithNotes(this.database, contentId)
      return chapters || []
    } catch (error) {
      ErrorService.handleDatabaseError(error as Error, 'note loading')
      return []
    }
  }
}