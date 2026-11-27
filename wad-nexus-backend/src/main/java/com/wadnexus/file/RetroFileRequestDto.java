package com.wadnexus.file;

import java.util.List;

import org.springframework.web.multipart.MultipartFile;

public class RetroFileRequestDto {
	private String title;
    private String fileType;
    private String author;
    private String description;
    private Long uploaderId;
    private MultipartFile file;
    
    private List<MultipartFile> screenshotFiles;

    public RetroFileRequestDto() {}

	public String getTitle() {
		return title;
	}

	public void setTitle(String title) {
		this.title = title;
	}

	public String getFileType() {
		return fileType;
	}

	public void setFileType(String fileType) {
		this.fileType = fileType;
	}

	public String getAuthor() {
		return author;
	}

	public void setAuthor(String author) {
		this.author = author;
	}

	public String getDescription() {
		return description;
	}

	public void setDescription(String description) {
		this.description = description;
	}

	public Long getUploaderId() {
		return uploaderId;
	}

	public void setUploaderId(Long uploaderId) {
		this.uploaderId = uploaderId;
	}

	public MultipartFile getFile() {
		return file;
	}

	public void setFile(MultipartFile file) {
		this.file = file;
	}

	public List<MultipartFile> getScreenshotFiles() {
		return screenshotFiles;
	}

	public void setScreenshotFiles(List<MultipartFile> screenshotFiles) {
		this.screenshotFiles = screenshotFiles;
	}

}
