package com.wadnexus.file;

import java.util.List;

public class RetroFileResponseDto {
	private Long id;
    private String title;
    private String fileType;
    private String cloudStorageUrl;
    private String author;
    private String description;
    private Long downloadCount;
    private List<String> screenshotUrls;
    private String uploaderName;

    public RetroFileResponseDto(RetroFile file) {
        this.id = file.getId();
        this.title = file.getTitle();
        this.fileType = file.getFileType();
        this.cloudStorageUrl = file.getCloudStorageUrl();
        this.author = file.getAuthor();
        this.description = file.getDescription();
        this.downloadCount = file.getDownloadCount();
        this.screenshotUrls = file.getScreenshotUrls();
        this.uploaderName = file.getUploader().getUsername();
    }

    // Getters
    public Long getId() { return id; }
    public String getTitle() { return title; }
    public String getFileType() { return fileType; }
    public String getCloudStorageUrl() { return cloudStorageUrl; }
    public String getAuthor() { return author; }
    public String getDescription() { return description; }
    public Long getDownloadCount() { return downloadCount; }
    public List<String> getScreenshotUrls() { return screenshotUrls; }
    public String getUploaderName() { return uploaderName; }
}
